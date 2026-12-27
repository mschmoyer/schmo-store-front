/** What the sign-in endpoints for apps share. */

import { mcpAccess } from '@/lib/mcp/access';
import { describeFailure } from '@/lib/mcp/calls';
import { endConnections } from '@/lib/mcp/connections';
import { getAuth } from '../auth';
import { getAuthOrigin } from '../env';
import { recordAuthEvent, sourceOf } from '../events';
import { appHost } from './apps';
import { refreshTokenExists, type PresentedToken } from './tokens';

/** Request headers worth passing on. Not the cookie: these endpoints take no authority from a browser. */
const PASSED_ON = ['authorization', 'content-type', 'dpop', 'user-agent', 'x-forwarded-for'];

/**
 * An error in the shape OAuth clients parse.
 *
 * @param status - HTTP status.
 * @param error - The standard's code.
 * @param description - For whoever is debugging the app.
 * @returns The response, never stored.
 */
export function oauthError(status: number, error: string, description: string): Response {
  return Response.json(
    { error, error_description: description },
    { status, headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' } }
  );
}

/**
 * Wrap an endpoint so it exists only while apps can connect, and never leaks an error.
 *
 * @param handler - The endpoint.
 * @returns A route handler: 404 when the feature is off, 503 on an unexpected failure.
 */
export function oauthRoute(handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      if ((await mcpAccess()) === 'off') return oauthError(404, 'not_found', 'Not found');
      return await handler(request);
    } catch (error) {
      // Never "invalid_grant": the app would throw away a good sign-in because our database was busy.
      console.error(`[oauth] ${request.method} ${new URL(request.url).pathname} failed:`, describeFailure(error));
      return oauthError(503, 'temporarily_unavailable', 'RebelShops could not answer. Try again in a minute.');
    }
  };
}

/**
 * Whether a parameter was sent twice, which OAuth forbids: two readers could each believe a different one.
 *
 * @param params - A query or a form.
 * @returns `true` when one was. `resource` may repeat.
 */
export function repeatsParameter(params: URLSearchParams): boolean {
  const names = [...params.keys()].filter((name) => name !== 'resource');
  return names.length !== new Set(names).size;
}

/**
 * Read an app's form.
 *
 * @param request - The request.
 * @returns The fields and the raw body, or the refusal to send instead.
 */
export async function readForm(request: Request): Promise<{ form: URLSearchParams; body: string } | Response> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('content-type') ?? '')) {
    return oauthError(400, 'invalid_request', 'Send the request as application/x-www-form-urlencoded');
  }
  const body = await request.text();
  const form = new URLSearchParams(body);
  if (repeatsParameter(form)) return oauthError(400, 'invalid_request', 'A parameter was sent more than once');
  return { form, body };
}

/**
 * Hand a request from an app's server to the library.
 *
 * @param request - The original, for its path and headers.
 * @param body - The body already read, for a POST.
 * @returns The library's answer.
 */
export async function forward(request: Request, body?: string): Promise<Response> {
  const headers = new Headers();
  for (const name of PASSED_ON) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // On our own origin whatever host the platform used, so every address in the answer is the public one.
  const url = new URL(new URL(request.url).pathname, getAuthOrigin());
  return getAuth().handler(new Request(url, { method: request.method, headers, body }));
}

/**
 * End a connection when one of its used refresh tokens has just come back.
 *
 * Refresh tokens work once, so a second use means two people hold a copy. The library answers by deleting
 * every token the app has for that merchant, and tells nobody. The row vanishing is how we know.
 *
 * @param request - Who sent it.
 * @param presented - The token, looked up before the library saw it.
 * @returns `true` when it was a replay.
 */
export async function endIfReplayed(request: Request, presented: PresentedToken): Promise<boolean> {
  if (await refreshTokenExists(presented.id)) return false;
  const [ended] = await endConnections(presented.userId, { clientId: presented.clientId });
  // Nothing ended: the merchant disconnected the app at the same moment.
  if (ended) {
    const host = appHost(ended.clientId);
    await recordAuthEvent(presented.userId, 'app_token_replayed', sourceOf(request.headers), { host });
  }
  return true;
}
