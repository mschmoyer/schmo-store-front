/**
 * The V2 API for stores that signed in, by way of ShipStation's MCP server.
 *
 * Signing in earns a token for the MCP server only; `api.shipstation.com` takes API keys. So this is a
 * `fetch` that answers V2 requests by calling the matching tool, and everything above it (retries, sync,
 * order push, webhooks) works the same for both kinds of store.
 *
 * Observed on 2026-12-24, and the reason for most of what follows:
 *
 * - List tools read every page themselves and refuse or ignore `page`. We cut the pages here, and never
 *   pass on their `links`, which still point at page 2.
 * - Answers are summaries. A product comes back without its price, weight or image, and the list of what
 *   was left out is incomplete. The full record is a second call, made for every answer that offers one:
 *   syncing a summary would blank those columns.
 */

import { Client, ProtocolError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { SHIPSTATION_API_BASE, shipStationMcpUrl } from './baseUrl';
import { RECONNECT_MESSAGE, ReconnectRequiredError, type OAuthSession } from './credential';

type Json = Record<string, unknown>;

/** Rows per page when a cursor request names no size, as `PAGE_SIZE` in `sync.ts`. */
const DEFAULT_PAGE_SIZE = 100;

/** Slower than one API call: a list tool reads the whole collection before it answers. */
export const MCP_TIMEOUT_MS = 45_000;

/** Long enough to page through one list, short enough that a sync never works from an old one. */
const REUSE_LIST_MS = 2 * 60_000;

/** One V2 request, as the tool that serves it. */
interface ToolCall {
  tool: string;
  args: Json;
  /** Where a list's rows are. Absent for a write. */
  collection?: string;
}

/** What came of a tool call, in HTTP terms. */
type Outcome =
  | { ok: true; body: unknown }
  | { ok: false; status: number; message: string; retryAfter?: string | null };

/** Collections by path: the tool, where its rows are, and the filters it accepts. */
const LISTS: Record<string, { tool: string; collection: string; filters: readonly string[] }> = {
  '/v2/warehouses': { tool: 'get_warehouses', collection: 'warehouses', filters: [] },
  '/v2/products': { tool: 'list_products', collection: 'products', filters: ['sku', 'name', 'active'] },
  '/v2/inventory': {
    tool: 'get_inventory',
    collection: 'inventory',
    filters: ['inventory_warehouse_id', 'inventory_location_id', 'group_by'],
  },
  '/v2/inventory_warehouses': { tool: 'get_inventory_warehouses', collection: 'inventory_warehouses', filters: [] },
  '/v2/inventory_locations': { tool: 'get_inventory_locations', collection: 'inventory_locations', filters: [] },
  '/v2/shipments': { tool: 'get_shipments', collection: 'shipments', filters: ['external_shipment_id'] },
  '/v2/labels': { tool: 'get_labels', collection: 'labels', filters: ['created_at_start', 'sort_by', 'sort_dir'] },
  '/v2/fulfillments': {
    tool: 'list_fulfillments',
    collection: 'fulfillments',
    filters: ['create_date_start', 'sort_by', 'sort_dir'],
  },
  '/v2/environment/webhooks': { tool: 'list_webhooks', collection: 'webhooks', filters: [] },
};

const recentLists = new Map<string, { at: number; rows: unknown[] }>();

/**
 * Whether a value is a plain JSON object.
 *
 * @param value - Anything parsed from JSON.
 * @returns True for an object that is not an array or null.
 */
function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Build the response a V2 caller expects.
 *
 * @param status - HTTP status.
 * @param body - JSON body.
 * @param retryAfter - ShipStation's own `Retry-After`, if it sent one.
 * @returns The response.
 */
function answer(status: number, body: unknown, retryAfter?: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...(retryAfter ? { 'retry-after': retryAfter } : {}) },
  });
}

/**
 * Find the tool for a V2 request that changes something.
 *
 * @param method - HTTP method.
 * @param path - Request path.
 * @param body - Parsed request body.
 * @returns The call, or null when no tool covers it.
 */
function writeCall(method: string, path: string, body: Json): ToolCall | null {
  if (method === 'POST' && path === '/v2/shipments') {
    const shipments = Array.isArray(body.shipments) ? body.shipments : [];
    return shipments.length === 1
      ? { tool: 'create_shipment', args: { shipment: shipments[0] } }
      : { tool: 'create_shipments_bulk', args: { shipments } };
  }
  if (method === 'POST' && path === '/v2/environment/webhooks') return { tool: 'create_webhook', args: body };
  const webhook = path.match(/^\/v2\/environment\/webhooks\/([^/]+)$/);
  if (method === 'DELETE' && webhook) {
    return { tool: 'delete_webhook', args: { webhook_id: decodeURIComponent(webhook[1]) } };
  }
  return null;
}

/**
 * Put a write's answer in the shape the V2 API gives.
 *
 * @param tool - The tool that ran.
 * @param body - What it returned.
 * @returns The V2 body.
 */
function writeBody(tool: string, body: unknown): Json {
  if (!isObject(body)) return {};
  if (tool.startsWith('create_shipment') && !Array.isArray(body.shipments)) {
    // It ran, so losing the id here would report an order that exists as one that failed.
    if (isObject(body.shipment)) return { shipments: [body.shipment] };
    if (body.shipment_id) return { shipments: [body] };
  }
  if (tool === 'create_webhook' && !body.webhook_id && isObject(body.webhook)) return body.webhook;
  return body;
}

/**
 * Find a list's rows. A list that cannot be found is never treated as empty: "no such order" is what
 * decides whether one is created.
 *
 * @param body - What the tool returned.
 * @param collection - The expected key.
 * @returns The rows, or null.
 */
function rowsIn(body: unknown, collection: string): unknown[] | null {
  if (Array.isArray(body)) return body;
  if (!isObject(body)) return null;
  if (Array.isArray(body[collection])) return body[collection];
  // The V2 API returns this one as a bare array, so the tool has no key to copy and picks its own.
  if (collection !== 'webhooks') return null;
  const lists = Object.entries(body).filter(([key, value]) => key !== '_mcp' && Array.isArray(value));
  return lists.length === 1 ? (lists[0][1] as unknown[]) : null;
}

/**
 * Read a failed tool call's HTTP status. The tool does not promise to give one.
 *
 * @param error - The error it returned.
 * @param message - Its message.
 * @returns ShipStation's status when it can be found, 400 for a refused argument, else 502.
 */
function statusOf(error: unknown, message: string): number {
  if (isObject(error)) {
    for (const key of ['status', 'status_code', 'statusCode', 'http_status']) {
      const status = Number(error[key]);
      if (status >= 400 && status < 600) return status;
    }
  }
  const named = message.match(/\b(?:HTTP|status(?:[ _]code)?)\D{0,3}([45]\d\d)\b/i);
  if (named) return Number(named[1]);
  return /validation failed/i.test(message) ? 400 : 502;
}

/**
 * Read a tool result.
 *
 * @param result - As returned by the MCP client.
 * @returns The body, or what went wrong.
 */
function readResult(result: Awaited<ReturnType<Client['callTool']>>): Outcome {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content.map((part) => (part.type === 'text' ? part.text : '')).join('');

  let body: unknown = result.structuredContent;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      // Plain text. An error is allowed to be; anything else is caught below.
    }
  }

  if (result.isError || (isObject(body) && body.ok === false)) {
    const error = isObject(body) ? body.error : undefined;
    const message = isObject(error) && typeof error.message === 'string' ? error.message : text;
    return { ok: false, status: statusOf(error, message), message: message || 'ShipStation refused the request' };
  }
  if (body === undefined && text) {
    return { ok: false, status: 502, message: 'ShipStation sent an answer we could not read' };
  }
  return { ok: true, body: body ?? {} };
}

/**
 * Call one tool and fetch its full answer, in one MCP connection.
 *
 * @param session - The store's sign-in.
 * @param call - What to run.
 * @param fetchImpl - Reaches ShipStation.
 * @param signal - Gives up.
 * @returns What came of it.
 * @throws When nothing answered, as `fetch` does.
 */
async function runTool(
  session: OAuthSession,
  call: ToolCall,
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<Outcome> {
  // The client reports failures as exceptions without the header or, for our own errors, the type.
  const seen: { refusal?: { status: number; retryAfter: string | null }; tokenError?: unknown } = {};
  const noteTokenError = (error: unknown): never => {
    seen.tokenError = error;
    throw error;
  };

  const client = new Client({ name: 'rebelshops', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(shipStationMcpUrl()), {
    fetch: async (input, init) => {
      const response = await fetchImpl(input, init);
      if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
        seen.refusal = response.ok
          ? undefined
          : { status: response.status, retryAfter: response.headers.get('retry-after') };
      }
      return response;
    },
    authProvider: {
      token: () => session.token(fetchImpl).catch(noteTokenError),
      onUnauthorized: () => session.refresh(fetchImpl).catch(noteTokenError),
    },
    onInsufficientScope: 'throw',
  });
  // `signal` decides when to give up; this only keeps the client's own 60 seconds out of the way.
  const options = { signal, timeout: 10 * MCP_TIMEOUT_MS };
  const invoke = async (name: string, args: Json): Promise<Outcome> =>
    readResult(await client.callTool({ name, arguments: args }, options));

  try {
    await client.connect(transport, options);
    const summary = await invoke('invoke_shipstation_tool', { tool_name: call.tool, arguments: call.args });
    const resultId = summary.ok && isObject(summary.body) && isObject(summary.body._mcp)
      ? summary.body._mcp.result_id
      : undefined;
    if (!summary.ok || typeof resultId !== 'string') return summary;

    const summaryRows = call.collection ? rowsIn(summary.body, call.collection) : null;
    if (summaryRows?.length === 0) return summary;

    if (!call.collection) {
      // The change is made. Failing to read more about it must not report it as not made.
      const full = await invoke('reveal_tool_result', { result_id: resultId }).catch(() => summary);
      return full.ok ? full : summary;
    }

    const full = await invoke('reveal_tool_result', { result_id: resultId });
    if (full.ok && rowsIn(full.body, call.collection)?.length !== summaryRows?.length) {
      return { ok: false, status: 502, message: 'ShipStation returned only part of the list' };
    }
    return full;
  } catch (error) {
    if (signal.aborted) throw new DOMException('The request was aborted', 'AbortError');
    if (seen.tokenError instanceof ReconnectRequiredError) {
      return { ok: false, status: 401, message: RECONNECT_MESSAGE };
    }
    // Could not renew just now, which is not the same as being signed out.
    if (seen.tokenError) throw seen.tokenError;
    if (seen.refusal) {
      const { status } = seen.refusal;
      return { ok: false, ...seen.refusal, message: status === 401 ? RECONNECT_MESSAGE : `HTTP ${status}` };
    }
    // An answer, though not to our question: the tool is gone, or its arguments changed.
    if (error instanceof ProtocolError) return { ok: false, status: 400, message: error.message };
    throw error;
  } finally {
    if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}

/**
 * Answer one V2 list request.
 *
 * @param session - The store's sign-in.
 * @param url - The V2 request.
 * @param fetchImpl - Reaches ShipStation.
 * @param signal - Gives up.
 * @returns A page in the V2 shape.
 */
async function readPage(
  session: OAuthSession,
  url: URL,
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<Response> {
  const { tool, collection, filters } = LISTS[url.pathname];
  const query = url.searchParams;
  const args: Json = {};
  for (const name of filters) {
    if (query.has(name)) args[name] = query.get(name);
  }

  // The V2 API takes up to 50 `sku` parameters and the tool takes one, so several are picked out here.
  const skus = url.pathname === '/v2/inventory' ? query.getAll('sku') : [];
  if (skus.length === 1) args.sku = skus[0];
  const wanted = skus.length > 1 ? new Set(skus.map((sku) => sku.toLowerCase())) : null;

  const size = Number(query.get('page_size') ?? query.get('limit')) || DEFAULT_PAGE_SIZE;
  const offset = query.has('cursor') ? Number(query.get('cursor')) || 0 : ((Number(query.get('page')) || 1) - 1) * size;

  // Dates are left out: each page asks for "the last 30 days" a moment later than the one before it.
  const lasting = Object.entries(args).filter(([name]) => !name.endsWith('_start'));
  const key = JSON.stringify([session.cacheKey, tool, lasting]);
  const recent = recentLists.get(key);

  let rows: unknown[];
  if ((offset > 0 || wanted) && recent && Date.now() - recent.at < REUSE_LIST_MS) {
    rows = recent.rows;
  } else {
    const outcome = await runTool(session, { tool, args, collection }, fetchImpl, signal);
    if (!outcome.ok) return failed(outcome);
    const found = rowsIn(outcome.body, collection);
    if (!found) return answer(502, { message: `ShipStation sent no ${collection} list` });
    rows = found;

    const total = isObject(outcome.body) ? Number(outcome.body.total) : NaN;
    if (total > rows.length) {
      return answer(422, {
        message:
          `ShipStation returned ${rows.length} of ${total} ${collection.replace(/_/g, ' ')}. ` +
          'Connect with an API key under Integrations to read them all.',
      });
    }
    for (const [name, entry] of recentLists) {
      if (Date.now() - entry.at >= REUSE_LIST_MS) recentLists.delete(name);
    }
    recentLists.set(key, { at: Date.now(), rows });
  }

  if (wanted) {
    const matching = rows.filter(
      (row) => isObject(row) && typeof row.sku === 'string' && wanted.has(row.sku.toLowerCase())
    );
    return answer(200, { [collection]: matching, total: matching.length, links: { next: {} } });
  }

  const end = offset + size;
  const next = new URL(url.pathname, SHIPSTATION_API_BASE);
  next.searchParams.set('cursor', String(end));
  return answer(200, {
    [collection]: rows.slice(offset, end),
    total: rows.length,
    links: { next: end < rows.length ? { href: next.href } : {} },
  });
}

/**
 * Turn a failed call into the response a V2 caller expects.
 *
 * @param outcome - What went wrong.
 * @returns The response. `message` is fit to show a merchant only for a sign-out; the rest is ShipStation's.
 */
function failed(outcome: Extract<Outcome, { ok: false }>): Response {
  const { status, message, retryAfter } = outcome;
  return answer(
    status,
    message === RECONNECT_MESSAGE ? { message } : { errors: [{ message }] },
    retryAfter
  );
}

/**
 * A `fetch` for V2 URLs that calls ShipStation as the signed-in merchant.
 *
 * @param session - The store's sign-in.
 * @param fetchImpl - Reaches ShipStation. Injected by tests.
 * @returns Something to use in place of `fetch`. A failure with a top-level `message` is one this module
 *   worded for the merchant.
 */
export function mcpFetch(session: OAuthSession, fetchImpl: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const signal = init?.signal ?? AbortSignal.timeout(MCP_TIMEOUT_MS);

    if (method === 'GET' && Object.hasOwn(LISTS, url.pathname)) {
      return readPage(session, url, fetchImpl, signal);
    }

    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    const call = writeCall(method, url.pathname, isObject(body) ? body : {});
    if (!call) return answer(400, { errors: [{ message: `No ShipStation tool covers ${method} ${url.pathname}` }] });

    const outcome = await runTool(session, call, fetchImpl, signal);
    return outcome.ok ? answer(200, writeBody(call.tool, outcome.body)) : failed(outcome);
  };
}
