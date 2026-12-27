/**
 * `POST /api/oauth/consent`: the merchant's answer to an app that wants in.
 *
 * The library has a consent endpoint of its own. It is not routed, because this one also asks for a second
 * factor: a stolen cookie dies in seven days, and must not be able to buy an app ninety.
 */

import { NextResponse } from 'next/server';
import { isAPIError } from 'better-auth/api';
import { getAuth } from '@/lib/auth/auth';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { requireStepUp } from '@/lib/auth/mfa/policy';
import { OFFLINE_ACCESS } from '@/lib/auth/oauth/plugins';
import { readAppRequest, type AppRequest } from '@/lib/auth/oauth/request';
import { badRequest, readBody, withSession } from '@/lib/auth/route';
import { canUseMcp } from '@/lib/mcp/access';
import { openConnection, ownedStores } from '@/lib/mcp/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPIRED = 'This request has run out. Go back to the app and connect again.';

/** The strings in a value that should be a list of them. */
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [];

/**
 * Pass the answer to the library.
 *
 * @returns Where the browser goes next: the app's own return address with a code, or with a refusal.
 *   `null` when the library would not have it, or says to go anywhere else.
 */
async function settle(app: AppRequest, headers: Headers, accept: boolean, scope?: string): Promise<string | null> {
  try {
    const { url } = await getAuth().api.oauth2Consent({ body: { accept, scope, oauth_query: app.query }, headers });
    const target = new URL(url);
    const agreed = new URL(app.redirectUri);
    const isTheirs = (['protocol', 'host', 'pathname'] as const).every((part) => target[part] === agreed[part]);
    return isTheirs && target.searchParams.has(accept ? 'code' : 'error') ? url : null;
  } catch (error) {
    if (isAPIError(error)) return null;
    throw error;
  }
}

/** Answer with `{ query, accept, scopes, stores }`. The browser then goes to the address returned. */
export const POST = withSession(async (request, session) => {
  if (!(await canUseMcp(session.isAdmin))) {
    return NextResponse.json({ success: false, error: 'Connecting an app isn’t available on this account yet.' }, { status: 404 });
  }
  const body = await readBody(request);
  const app = typeof body.query === 'string' ? await readAppRequest(body.query) : null;
  if (!app) return badRequest(EXPIRED);

  if (body.accept !== true) {
    const url = await settle(app, request.headers, false);
    return url ? NextResponse.json({ success: true, data: { url } }) : badRequest(EXPIRED);
  }

  // Only what the app asked for, whatever was posted.
  const ticked = new Set(strings(body.scopes));
  const scopes = app.scopes.filter((scope) => ticked.has(scope));
  if (scopes.length === 0) return badRequest('Choose at least one permission.');
  const owned = new Set((await ownedStores(session.userId)).map((store) => store.id));
  const storeIds = [...new Set(strings(body.stores))];
  if (storeIds.length === 0) return badRequest('Choose at least one store.');
  if (!storeIds.every((id) => owned.has(id))) return badRequest('One of those stores isn’t yours any more. Reload the page.');

  const denied = await requireStepUp(session);
  if (denied) return denied;

  const askedToStay = (new URLSearchParams(app.query).get('scope') ?? '').split(' ').includes(OFFLINE_ACCESS);
  const url = await settle(app, request.headers, true, [...(askedToStay ? [OFFLINE_ACCESS] : []), ...scopes].join(' '));
  if (!url) return badRequest(EXPIRED);

  // Before the code is handed over: a code without a connection is worthless, and never the other way round.
  const { clientId, name, host } = app;
  const outcome = await openConnection({ userId: session.userId, clientId, clientName: name, scopes, storeIds });
  await recordAuthEvent(
    session.userId,
    outcome === 'changed' ? 'app_permissions_changed' : 'app_connected',
    sourceOf(request.headers),
    { host, scopes, storeIds }
  );
  return NextResponse.json({ success: true, data: { url } });
});
