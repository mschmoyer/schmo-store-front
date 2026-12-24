/**
 * A stand-in for ShipStation's sign-in and MCP server, in front of a stand-in V2 API.
 *
 * Copies what the real one was observed to do on 2026-12-24: list tools read every page and take no
 * `page`, answers are summaries, and the full record is a second call. Two things are stricter than we
 * know the real one to be, because the app has to survive them: a refresh token works once, and a tool
 * argument nobody listed is an error.
 *
 * Serves `npm run dev:mock` and the unit tests. Not a credential in sight: every token is made up here.
 */

import { createHash, randomUUID } from 'node:crypto';

/** Tool name to V2 request. `list` names the collection. */
const TOOLS = {
  get_warehouses: { path: '/v2/warehouses', list: 'warehouses', filters: [] },
  list_products: { path: '/v2/products', list: 'products', filters: ['sku', 'name', 'active'] },
  get_inventory: { path: '/v2/inventory', list: 'inventory', filters: ['sku', 'inventory_warehouse_id', 'inventory_location_id', 'group_by'] },
  get_inventory_warehouses: { path: '/v2/inventory_warehouses', list: 'inventory_warehouses', filters: [] },
  get_inventory_locations: { path: '/v2/inventory_locations', list: 'inventory_locations', filters: [] },
  get_shipments: { path: '/v2/shipments', list: 'shipments', filters: ['external_shipment_id'] },
  get_labels: { path: '/v2/labels', list: 'labels', filters: ['created_at_start', 'sort_by', 'sort_dir'] },
  list_fulfillments: { path: '/v2/fulfillments', list: 'fulfillments', filters: ['create_date_start', 'sort_by', 'sort_dir'] },
  list_webhooks: { path: '/v2/environment/webhooks', list: 'webhooks', filters: [] },
  create_shipment: { path: '/v2/shipments', filters: ['shipment'], body: ({ shipment }) => ({ shipments: [shipment] }) },
  create_webhook: { path: '/v2/environment/webhooks', filters: ['name', 'event', 'url', 'headers', 'store_id'], body: (args) => args },
  delete_webhook: { path: '/v2/environment/webhooks', filters: ['webhook_id'], method: 'DELETE' },
};

/** Left out of a summary, and not all of it admitted to. */
const SUMMARISED_AWAY = ['price', 'customs_value', 'weight', 'image_url', 'description', 'origin_address', 'return_address', 'items'];

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/**
 * Build the stand-in.
 *
 * @param {object} options
 * @param {string} options.origin - Where it is served, without a trailing slash.
 * @param {(url: string, init?: RequestInit) => Promise<Response>} options.api - Reaches the V2 stand-in.
 * @returns The handler, and levers for tests.
 */
export function mockShipStationMcp({ origin, api }) {
  // The id carries the registration, so restarting the mock does not strand one the app has stored.
  const clientFor = (id) => {
    const [, uris] = id?.match(/^mock-client-[^.]+\.(.+)$/) ?? [];
    return uris && { client_id: id, redirect_uris: JSON.parse(Buffer.from(uris, 'base64url').toString()) };
  };
  const codes = new Map();
  const accessTokens = new Set();
  const refreshTokens = new Set();
  const results = new Map();
  const mock = {
    /** Every tool run, `reveal_tool_result` included. */
    calls: [],
    /** Refreshes asked for, whether or not they worked. */
    refreshes: 0,
    /** Seconds a new access token is said to last. */
    lifetime: 3600,
    /** Make every access token stop working, as time would. */
    expire: () => accessTokens.clear(),
    /** End every sign-in, as a merchant removing the app would. */
    revoke: () => (accessTokens.clear(), refreshTokens.clear()),
    /**
     * Answer the consent page.
     *
     * @param {string} href - What the app sent the browser to.
     * @param {boolean} approved - Whether the merchant agreed.
     * @returns {string} Where ShipStation sends them next.
     */
    decide(href, approved = true) {
      const query = new URL(href).searchParams;
      const client = clientFor(query.get('client_id'));
      const redirectUri = query.get('redirect_uri');
      if (!client?.redirect_uris.includes(redirectUri)) throw new Error('Unknown client or redirect');
      if (query.get('code_challenge_method') !== 'S256') throw new Error('PKCE is required');
      const back = new URL(redirectUri);
      back.searchParams.set('state', query.get('state') ?? '');
      back.searchParams.set('iss', `${origin}/`);
      if (approved) {
        const code = randomUUID();
        codes.set(code, { clientId: client.client_id, redirectUri, challenge: query.get('code_challenge'), scope: query.get('scope') ?? '' });
        back.searchParams.set('code', code);
      } else {
        back.searchParams.set('error', 'access_denied');
      }
      return back.href;
    },
    handle,
  };

  const issue = (clientId, offline) => {
    const access = `mock-access-${randomUUID()}`;
    accessTokens.add(access);
    const answer = { access_token: access, token_type: 'Bearer', expires_in: mock.lifetime };
    if (!offline) return json(answer);
    const refresh = `mock-refresh-${clientId}-${randomUUID()}`;
    refreshTokens.add(refresh);
    return json({ ...answer, refresh_token: refresh });
  };

  const token = async (request) => {
    const form = new URLSearchParams(await request.text());
    const clientId = form.get('client_id');
    if (!clientFor(clientId)) return json({ error: 'invalid_client' }, 401);

    if (form.get('grant_type') === 'refresh_token') {
      mock.refreshes += 1;
      const used = form.get('refresh_token');
      if (!used?.startsWith(`mock-refresh-${clientId}-`) || !refreshTokens.delete(used)) {
        return json({ error: 'invalid_grant' }, 400);
      }
      return issue(clientId, true);
    }
    const code = codes.get(form.get('code'));
    codes.delete(form.get('code'));
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    if (code?.clientId !== clientId || code.redirectUri !== form.get('redirect_uri') || code.challenge !== challenge) {
      return json({ error: 'invalid_grant' }, 400);
    }
    return issue(clientId, code.scope.split(' ').includes('offline'));
  };

  /** Run a tool against the V2 stand-in, reading every page of a list. */
  const run = async (name, args) => {
    const tool = TOOLS[name];
    const refused = tool && Object.keys(args).find((key) => !tool.filters.includes(key));
    if (!tool || refused) throw new Error(`Argument validation failed for ${name}${refused ? `: ${refused}` : ''}`);

    const call = async (url, init) => {
      const response = await api(`${url}`, init);
      const text = await response.text();
      const body = text ? JSON.parse(text) : {};
      if (!response.ok) {
        throw Object.assign(new Error(body.errors?.[0]?.message ?? 'Upstream error'), { status: response.status });
      }
      return body;
    };
    if (tool.body) return call(tool.path, { method: 'POST', body: JSON.stringify(tool.body(args)) });
    if (tool.method) return call(`${tool.path}/${args.webhook_id}`, { method: tool.method });

    const query = new URLSearchParams(args);
    const first = await call(`${tool.path}?${query}`, { method: 'GET' });
    if (Array.isArray(first)) return { [tool.list]: first };
    const rows = [...first[tool.list]];
    const cursors = name.startsWith('get_inventory');
    let next = cursors ? first.links?.next?.href : (first.pages ?? 1) > 1;
    for (let page = 2; next; page += 1) {
      if (!cursors) query.set('page', String(page));
      const more = await call(`${tool.path}?${cursors ? new URL(next).searchParams : query}`, { method: 'GET' });
      rows.push(...more[tool.list]);
      next = cursors ? more.links?.next?.href : page < more.pages;
    }
    // Still says there is a page 2, after handing over everything. So does the real one.
    const links = (first.pages ?? 1) > 1 ? { next: { href: `${origin}${tool.path}?page=2` } } : { next: {} };
    return { [tool.list]: rows, total: rows.length, ...(cursors ? {} : { links }) };
  };

  /** Hand back a summary, keeping the whole answer to be asked for. */
  const summarise = (body) => {
    const id = randomUUID();
    results.set(id, body);
    const shorten = (row) => Object.fromEntries(Object.entries(row).filter(([key]) => !SUMMARISED_AWAY.includes(key)));
    const short = Object.fromEntries(
      Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? value.map(shorten) : value])
    );
    return { ...short, _mcp: { response_mode: 'compact', omitted_fields: ['description'], result_id: id } };
  };

  const callTool = async ({ name, arguments: args = {} }) => {
    mock.calls.push(name === 'invoke_shipstation_tool' ? args.tool_name : name);
    let body;
    try {
      if (name === 'reveal_tool_result') body = results.get(args.result_id) ?? { ok: false, error: { message: 'Result expired' } };
      else body = summarise(await run(args.tool_name, args.arguments ?? {}));
    } catch (error) {
      body = { ok: false, error: { type: 'ToolInvocationError', message: error.message, status: error.status } };
    }
    return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: body.ok === false };
  };

  const rpc = async (request) => {
    if (!accessTokens.has(request.headers.get('authorization')?.replace(/^Bearer /, ''))) {
      return json({ error: 'invalid_token' }, 401, {
        'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
      });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const { id, method, params } = await request.json();
    if (id === undefined) return new Response(null, { status: 202 });
    const reply = (result) => json({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') {
      return reply({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'mock-shipstation', version: '1.0.0' },
      });
    }
    if (method === 'tools/call') return reply(await callTool(params));
    return json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  };

  /**
   * Answer a request.
   *
   * @param {Request} request - Anything addressed to `origin`.
   * @returns {Promise<Response>} The answer.
   */
  async function handle(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/mcp') return rpc(request);
    if (pathname.startsWith('/.well-known/oauth-protected-resource')) {
      return json({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/`], scopes_supported: ['offline', 'shipstation-mcp:all'] });
    }
    if (pathname === '/.well-known/oauth-authorization-server') {
      return json({
        issuer: `${origin}/`,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
        scopes_supported: ['offline', 'shipstation-mcp:all'],
        authorization_response_iss_parameter_supported: true,
      });
    }
    if (pathname === '/register' && request.method === 'POST') {
      const details = await request.json();
      const uris = Buffer.from(JSON.stringify(details.redirect_uris)).toString('base64url');
      return json({ ...details, client_id: `mock-client-${randomUUID()}.${uris}` }, 201);
    }
    if (pathname === '/token' && request.method === 'POST') return token(request);
    if (pathname === '/authorize') {
      const choice = searchParams.get('choice');
      if (choice) return Response.redirect(mock.decide(request.url, choice === 'approve'), 302);
      const link = (value) => `${pathname}?${new URLSearchParams([...searchParams, ['choice', value]])}`.replaceAll('&', '&amp;');
      return new Response(
        `<!doctype html><title>Mock ShipStation</title><h1>Mock ShipStation</h1>
         <p>RebelShops wants to use your account.</p>
         <a href="${link('approve')}">Approve</a> <a href="${link('deny')}">Deny</a>`,
        { headers: { 'content-type': 'text/html' } }
      );
    }
    return json({ error: 'not_found' }, 404);
  }

  return mock;
}
