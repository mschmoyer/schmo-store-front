/**
 * `GET /api/auth/oauth2/authorize`: an app sends the merchant's browser here to connect.
 *
 * The library checks the app, its return address and PKCE. This decides what the merchant sees: sign-in,
 * then our consent page, or a page saying why not. Never a silent yes.
 */

import { getAuth } from '@/lib/auth/auth';
import { getAuthOrigin } from '@/lib/auth/env';
import { returnAddress, isRecognisedApp } from '@/lib/auth/oauth/apps';
import { appErrorCode } from '@/lib/auth/oauth/errors';
import { mcpResource, OFFLINE_ACCESS } from '@/lib/auth/oauth/plugins';
import { AUTHORIZE_PATH, CONSENT_PATH } from '@/lib/auth/oauth/request';
import { oauthRoute, repeatsParameter } from '@/lib/auth/oauth/route';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { getSessionFromHeaders } from '@/lib/auth/session';
import { FIRST_SCOPES } from '@/lib/mcp/scopes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Per person. Each unknown app costs a fetch from its site and a row, so it cannot be unlimited. */
const REQUESTS_PER_TEN_MINUTES = 40;

/** Send the browser on. */
const go = (location: string): Response =>
  new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });

const explain = (code: unknown): Response =>
  go(`${getAuthOrigin()}/oauth/error?error=${encodeURIComponent(appErrorCode(code))}`);

/**
 * Whether an app may be told directly that its request was refused.
 *
 * The browser moves without a click. For an app anyone could have made, that would let a link to
 * RebelShops open any website, so those get our page instead.
 */
function mayReturnError(clientId: string, target: URL): boolean {
  if (target.searchParams.has('code') || !target.searchParams.has('error')) return false;
  return isRecognisedApp(clientId) || returnAddress(target.href).local;
}

/**
 * Start a connection.
 *
 * @param request - The browser, with the app's request in the address.
 * @returns A redirect to sign-in, the consent page, an explanation, or back to the app with an error.
 */
export const GET = oauthRoute(async (request) => {
  const params = new URL(request.url).searchParams;
  const clientId = params.get('client_id');
  if (!clientId || !params.get('redirect_uri') || repeatsParameter(params)) return explain('invalid_request');

  // Whatever the app asked: without this, one the merchant approved before would get a code unseen.
  params.set('prompt', 'consent');
  // Would send a signed-in merchant to sign in again, to a page that does not know the request.
  params.delete('max_age');
  // Without it the library issues a token that `/mcp` can never accept.
  if (!params.has('resource')) params.set('resource', mcpResource());
  // Left out, it would mean every permission there is.
  if (!params.get('scope')) params.set('scope', [OFFLINE_ACCESS, ...FIRST_SCOPES].join(' '));
  const path = `${AUTHORIZE_PATH}?${params}`;

  const session = await getSessionFromHeaders(request.headers);
  if (!session) return go(`${getAuthOrigin()}/login?next=${encodeURIComponent(path)}`);

  const limit = await consumeRateLimit(`oauth-authorize:${session.userId}`, REQUESTS_PER_TEN_MINUTES, 10 * 60);
  if (!limit.ok) return explain('slow_down');

  const headers = new Headers({ accept: 'text/html' });
  for (const name of ['cookie', 'user-agent', 'x-forwarded-for']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const answer = await getAuth().handler(new Request(new URL(path, getAuthOrigin()), { headers }));

  const location = answer.headers.get('location');
  if (!location) {
    // Some refusals are JSON, which a browser would show as text.
    const body: unknown = await answer.json().catch(() => null);
    return explain(body && typeof body === 'object' && 'error' in body ? body.error : null);
  }
  const target = new URL(location, getAuthOrigin());
  if (target.origin === getAuthOrigin()) {
    return target.pathname === CONSENT_PATH ? go(target.href) : explain(target.searchParams.get('error'));
  }
  return mayReturnError(clientId, target) ? go(target.href) : explain(target.searchParams.get('error'));
});
