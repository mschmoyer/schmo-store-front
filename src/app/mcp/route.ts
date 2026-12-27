/**
 * `/mcp`, where Claude, ChatGPT and any other assistant a merchant connects reach their store.
 *
 * Authority comes from the access token alone. A cookie is never read, so a page in the merchant's browser
 * gets nothing from calling this.
 */

import { requireMcpAuth } from '@better-auth/mcp';
import { bearerAuthChallengeResponse, OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';
import { getAuth } from '@/lib/auth/auth';
import { getAuthOrigin } from '@/lib/auth/env';
import { mcpResource, protectedResourceMetadataUrl } from '@/lib/auth/oauth/plugins';
import { mcpAccess } from '@/lib/mcp/access';
import { describeFailure } from '@/lib/mcp/calls';
import { isRecognisedApp, resolvePrincipal } from '@/lib/mcp/connections';
import { FIRST_SCOPES } from '@/lib/mcp/scopes';
import { answerMcp, MAX_REQUEST_BYTES, refuse, TOO_LARGE } from '@/lib/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ALLOW = 'POST, OPTIONS';

/** Send the app to sign in. Claude only does so on a real 401. */
const signInAgain = (message: string): Response =>
  bearerAuthChallengeResponse(new OAuthError(OAuthErrorCode.InvalidToken, message), {
    requiredScopes: FIRST_SCOPES,
    resourceMetadataUrl: protectedResourceMetadataUrl(),
  });

/** Whether a token was issued to an app. A session token could be signed with the same key. */
function isAccessToken(request: Request): boolean {
  const token = request.headers.get('authorization')?.split(' ').pop() ?? '';
  const header: unknown = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
  return typeof header === 'object' && header !== null && 'typ' in header && header.typ === 'at+jwt';
}

/** Whether a browser sent this from a page with no business here. Apps' own servers send no `Origin`. */
function isForeignPage(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin !== getAuthOrigin() && !isRecognisedApp(origin);
}

/** Check the token, then the connection behind it, and only then let the MCP library see the request. */
const authenticated = (request: Request): Promise<Response> =>
  requireMcpAuth(
    // The cast is for one optional setting whose type the library narrows to less than its own config allows.
    getAuth() as Parameters<typeof requireMcpAuth>[0],
    async (verified, claims) => {
      if (!isAccessToken(verified)) return signInAgain('This is not an access token');
      const principal = await resolvePrincipal(claims);
      return principal ? answerMcp(verified, principal) : signInAgain('This connection has ended. Connect again');
    },
    { resource: mcpResource(), challengeScopes: FIRST_SCOPES }
  )(request);

/** Answer, unless the feature is off, and never let a response be stored. */
async function respond(answer: () => Response | Promise<Response>): Promise<Response> {
  let response: Response;
  try {
    response = (await mcpAccess()) === 'off' ? refuse(404, 'Not found') : await answer();
  } catch (error) {
    // Never a 401: the app would throw away a good sign-in because our database was busy.
    console.error('[mcp] could not answer:', describeFailure(error));
    response = refuse(503, 'RebelShops could not answer. Try again in a minute.', { 'Retry-After': '60' });
  }
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

const notAllowed = (): Promise<Response> =>
  respond(() => refuse(405, 'Only POST is answered here.', { Allow: ALLOW }));

/**
 * One MCP request.
 *
 * @param request - JSON-RPC, with an access token.
 * @returns The answer, or 401, 403 or 413.
 */
export function POST(request: Request): Promise<Response> {
  return respond(() => {
    if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) return refuse(413, TOO_LARGE);
    if (isForeignPage(request)) return refuse(403, 'Requests from this web page are not accepted.');
    return authenticated(request);
  });
}

/** Older clients open a stream with GET and end a session with DELETE. There are neither, and 405 says so. */
export const GET = notAllowed;
export const DELETE = notAllowed;
export const HEAD = notAllowed;

/**
 * Which methods there are.
 *
 * @returns No CORS headers, so no web page can call this from a browser.
 */
export function OPTIONS(): Promise<Response> {
  return respond(() => new Response(null, { status: 204, headers: { Allow: ALLOW } }));
}
