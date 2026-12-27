/**
 * @jest-environment node
 */

/** What tokens are good for, and what makes them stop. The real library, routes and Postgres throughout. */

jest.unmock('@/lib/database/connection');
jest.unmock('@/lib/auth/session');
jest.mock('../../../platform/flags', () => ({ isFlagOn: jest.fn() }));
jest.mock('@better-auth/cimd/node', () => ({
  fetchClientMetadataResource: (input: RequestInfo | URL) => fetchFromWebsites(input),
}));

import { NextRequest } from 'next/server';
import { DELETE as disconnect } from '@/app/api/admin/connected-apps/[id]/route';
import { GET as connectedApps } from '@/app/api/admin/connected-apps/route';
import { POST as revoke } from '@/app/api/auth/oauth2/revoke/route';
import { DELETE as endSessions } from '@/app/api/auth/sessions/route';
import { GET as orders } from '@/app/api/admin/orders/route';
import { db, getPool } from '@/lib/database/connection';
import type { ConnectedApps } from '@/lib/mcp/connected-app';
import { currentGrant, openConnection, resolvePrincipal } from '@/lib/mcp/connections';
import { isFlagOn } from '@/lib/platform/flags';
import {
  ORIGIN, READ, RESOURCE, app, appEvents, askForTokens, authorize, claimsOf, cleanUp, connect, consent, exchange,
  fetchFromWebsites, isLocalDatabase, openSession, person, refresh, type AppDocument, type Person,
} from '../../../../../tests/fixtures/app-sign-in';

const flags = jest.mocked(isFlagOn);

/** Whether an access token still gets anywhere. */
const works = async (accessToken: string): Promise<boolean> => (await resolvePrincipal(claimsOf(accessToken))) !== null;

const browser = (who: Pick<Person, 'cookie'>, method = 'GET', body?: unknown): NextRequest =>
  new NextRequest(`${ORIGIN}/api/x`, {
    method,
    headers: { host: 'localhost:3000', origin: ORIGIN, cookie: who.cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** Connected apps as the security page reads them. */
async function listed(who: Person): Promise<ConnectedApps> {
  return ((await (await connectedApps(browser(who))).json()) as { data: ConnectedApps }).data;
}

/** Hand a token back, as an app does when somebody signs out of it. */
const handBack = (client: AppDocument, token: string): Promise<Response> =>
  revoke(
    new Request(`${ORIGIN}/api/auth/oauth2/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: client.client_id, token }),
    })
  );

const storedTokens = async (who: Person): Promise<number> =>
  (await db.query('SELECT 1 FROM "oauthRefreshToken" WHERE "userId" = $1', [who.id])).rows.length;

/** Move a connection's opening into the past, so that a new one is later than its tokens. */
const age = (who: Person): Promise<unknown> =>
  db.query(`UPDATE mcp_connections SET connected_at = now() - interval '1 minute' WHERE user_id = $1`, [who.id]);

(isLocalDatabase ? describe : describe.skip)('tokens', () => {
  beforeEach(() => {
    flags.mockImplementation(async (key) => key === 'mcp_everyone');
  });
  afterAll(async () => {
    await cleanUp();
    await getPool().end();
  });

  it('are for /mcp, for ten minutes, and say who and what', async () => {
    const [who, client] = [await person(), app()];
    const tokens = await connect(who, client);
    const claims = claimsOf(tokens.access_token);
    expect(claims).toMatchObject({ aud: RESOURCE, iss: `${ORIGIN}/api/auth`, sub: who.id, azp: client.client_id });
    expect(Number(claims.exp) - Number(claims.iat)).toBe(600);
    expect(JSON.parse(Buffer.from(tokens.access_token.split('.')[0], 'base64url').toString())).toMatchObject({ typ: 'at+jwt' });
    expect(await resolvePrincipal(claims)).toMatchObject({
      kind: 'mcp', userId: who.id, clientId: client.client_id, clientName: 'Claude', scopes: new Set(READ),
      stores: [{ id: who.storeIds[0], name: 'Shop 1', currency: 'USD' }],
    });
  });

  it('do not open the admin', async () => {
    const [who, client] = [await person(), app()];
    const { access_token } = await connect(who, client);
    const response = await orders(new NextRequest(`${ORIGIN}/api/admin/orders`, {
      headers: { authorization: `Bearer ${access_token}`, cookie: `rebelshops.session_token=${access_token}` },
    }));
    expect(response.status).toBe(401);
  });

  describe('a code', () => {
    it('works once', async () => {
      const [who, client] = [await person(), app()];
      const attempt = await authorize(who, client);
      const { url } = await consent(who, attempt.location);
      expect((await exchange(attempt, url)).status).toBe(200);
      expect(await exchange(attempt, url)).toMatchObject({ status: 400, error: 'invalid_grant' });
    });

    it.each<[string, Record<string, string>]>([
      ['a different return address', { redirect_uri: 'http://127.0.0.1:4100/elsewhere' }],
      ['somebody else’s proof', { code_verifier: 'v'.repeat(43) }],
      ['another server in mind', { resource: 'https://other.example/mcp' }],
    ])('is worthless with %s', async (_what, changes) => {
      const [who, client] = [await person(), app()];
      const attempt = await authorize(who, client);
      const { url } = await consent(who, attempt.location);
      const refused = await exchange(attempt, url, changes);
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.access_token).toBeUndefined();
    });

    it('is worthless to another app', async () => {
      const [who, client, thief] = [await person(), app(), app()];
      await connect(await person(), thief);
      const attempt = await authorize(who, client);
      const { url } = await consent(who, attempt.location);
      expect((await exchange({ ...attempt, app: thief }, url)).status).toBeGreaterThanOrEqual(400);
    });
  });

  it('are only ever sent as a form, with nothing said twice', async () => {
    const [who, client] = [await person(), app()];
    const tokens = await connect(who, client);
    const { POST } = await import('@/app/api/auth/oauth2/token/route');
    const form = new URLSearchParams({ client_id: client.client_id, grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
    const send = (body: string, type: string): Promise<Response> =>
      POST(new Request(`${ORIGIN}/api/auth/oauth2/token`, { method: 'POST', headers: { 'content-type': type }, body }));
    expect((await send(JSON.stringify(Object.fromEntries(form)), 'application/json')).status).toBe(400);
    expect((await send(`${form}&refresh_token=${tokens.refresh_token}`, 'application/x-www-form-urlencoded')).status).toBe(400);
    expect((await send(String(form), 'application/x-www-form-urlencoded')).status).toBe(200);
  });

  describe('refreshing', () => {
    it('gives a new pair, and never more permission', async () => {
      const [who, client] = [await person(), app()];
      const first = await connect(who, client);
      const wider = await askForTokens(client, {
        grant_type: 'refresh_token', refresh_token: first.refresh_token, scope: 'orders:write' });
      expect(wider.status).toBe(400);
      const second = await refresh(client, first.refresh_token);
      expect(second.status).toBe(200);
      expect(second.refresh_token).not.toBe(first.refresh_token);
      expect(await works(second.access_token)).toBe(true);
    });

    it('with a used token ends the connection, for whoever holds the newest one too', async () => {
      const [who, client] = [await person(), app()];
      const first = await connect(who, client);
      const second = await refresh(client, first.refresh_token);
      expect(await refresh(client, first.refresh_token)).toMatchObject({ status: 400, error: 'invalid_grant' });
      expect(await works(second.access_token)).toBe(false);
      expect(await refresh(client, second.refresh_token)).toMatchObject({ status: 400, error: 'invalid_grant' });
      expect(await appEvents(who.id)).toEqual(['app_connected', 'app_token_replayed']);
    });

    it('leaves another app of the same merchant alone when one is replayed', async () => {
      const [who, client, other] = [await person(), app(), app()];
      const [first, theirs] = [await connect(who, client), await connect(who, other)];
      await refresh(client, first.refresh_token);
      await refresh(client, first.refresh_token);
      expect(await works(theirs.access_token)).toBe(true);
      expect((await refresh(other, theirs.refresh_token)).status).toBe(200);
    });

    it('is not a replay when an app merely gets something else wrong', async () => {
      const [who, client] = [await person(), app()];
      const tokens = await connect(who, client);
      await askForTokens(client, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, resource: 'https://other.example' });
      expect(await works(tokens.access_token)).toBe(true);
      expect(await appEvents(who.id)).toEqual(['app_connected']);
    });
  });

  describe('stop at once when', () => {
    it('the merchant disconnects the app', async () => {
      const [who, client] = [await person(), app()];
      const tokens = await connect(who, client);
      const { available, apps } = await listed(who);
      expect(available).toBe(true);
      expect(apps).toMatchObject([{ name: 'Claude', host: new URL(client.client_id).host, recognised: false, scopes: READ }]);

      const end = async (whose: Person): Promise<number> =>
        (await disconnect(browser(whose, 'DELETE'), { params: Promise.resolve({ id: apps[0].id }) })).status;
      expect(await end(await person())).toBe(404);
      expect(await works(tokens.access_token)).toBe(true);
      expect(await end(who)).toBe(200);
      expect(await works(tokens.access_token)).toBe(false);
      expect(await storedTokens(who)).toBe(0);
      expect((await refresh(client, tokens.refresh_token)).error).toBe('invalid_grant');
      expect((await listed(who)).apps).toEqual([]);
      expect(await end(who)).toBe(404);
      expect(await appEvents(who.id)).toEqual(['app_connected', 'app_disconnected']);
    });

    it('90 days are up, and the first use clears away what is left', async () => {
      const [who, client] = [await person(), app()];
      const tokens = await connect(who, client);
      const expire = (): Promise<unknown> =>
        db.query(`UPDATE mcp_connections SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [who.id]);
      await expire();
      expect(await works(tokens.access_token)).toBe(false);
      expect(await storedTokens(who)).toBe(0);

      // The other way in: an app that slept past the end and starts by refreshing.
      const again = await connect(who, client);
      await expire();
      expect(await refresh(client, again.refresh_token)).toMatchObject({ status: 400, error: 'invalid_grant' });
      expect(await storedTokens(who)).toBe(0);
    });

    it('the person is deactivated, who then cannot refresh either', async () => {
      const [who, client] = [await person(), app()];
      const tokens = await connect(who, client);
      await db.query('UPDATE users SET is_active = FALSE WHERE id = $1', [who.id]);
      expect(await works(tokens.access_token)).toBe(false);
      expect((await refresh(client, tokens.refresh_token)).error).toBe('invalid_grant');
    });

    it('the store is sold', async () => {
      const [who, buyer, client] = [await person({ stores: 2 }), await person(), app()];
      const tokens = await connect(who, client, { stores: who.storeIds });
      await db.query('UPDATE stores SET owner_id = $1 WHERE id = $2', [buyer.id, who.storeIds[0]]);
      expect((await resolvePrincipal(claimsOf(tokens.access_token)))?.stores.map((store) => store.id)).toEqual([who.storeIds[1]]);
      await db.query('UPDATE stores SET owner_id = $1 WHERE id = $2', [buyer.id, who.storeIds[1]]);
      expect(await works(tokens.access_token)).toBe(false);
    });

    it('the feature is switched off, or narrowed to operators', async () => {
      const [who, client] = [await person(), app()];
      const tokens = await connect(who, client);
      flags.mockResolvedValue(false);
      expect(await works(tokens.access_token)).toBe(false);
      flags.mockImplementation(async (key) => key === 'mcp_operators');
      expect(await works(tokens.access_token)).toBe(false);
      await db.query('UPDATE users SET is_admin = TRUE WHERE id = $1', [who.id]);
      expect(await works(tokens.access_token)).toBe(true);
    });
  });

  it('from before a reconnect stay dead', async () => {
    const [who, client] = [await person(), app()];
    const old = await connect(who, client);
    const { apps } = await listed(who);
    await disconnect(browser(who, 'DELETE'), { params: Promise.resolve({ id: apps[0].id }) });
    const claims = { ...claimsOf(old.access_token), iat: Number(claimsOf(old.access_token).iat) - 2 };
    const fresh = await connect(who, client);
    expect(await works(fresh.access_token)).toBe(true);
    expect(await resolvePrincipal(claims)).toBeNull();
    expect((await refresh(client, old.refresh_token)).error).toBe('invalid_grant');
  });

  it('cannot do what the merchant has since unticked', async () => {
    const [who, client] = [await person(), app()];
    const wide = await connect(who, client);
    await age(who);
    await openConnection({
      userId: who.id, clientId: client.client_id, clientName: 'Claude', scopes: ['orders:read'], storeIds: who.storeIds });
    await age(who);
    expect((await resolvePrincipal(claimsOf(wide.access_token)))?.scopes).toEqual(new Set(['orders:read']));
  });

  it('are not issued for a store that is not the merchant’s, even if a caller forgets to check', async () => {
    const [who, stranger, client] = [await person(), await person(), app()];
    await connect(who, client);
    await expect(
      openConnection({ userId: who.id, clientId: client.client_id, clientName: 'x', scopes: ['orders:read'], storeIds: stranger.storeIds })
    ).rejects.toThrow('does not belong');
    // All or nothing: the old connection still stands.
    expect((await listed(who)).apps[0].stores.map((store) => store.id)).toEqual(who.storeIds);
  });

  describe('handed back by the app', () => {
    it('end the connection once none are left', async () => {
      const [who, client] = [await person(), app()];
      const [laptop, desktop] = [await connect(who, client), await connect(who, client)];
      expect((await handBack(client, laptop.refresh_token)).status).toBe(200);
      expect((await listed(who)).apps).toHaveLength(1);
      expect((await handBack(client, desktop.refresh_token)).status).toBe(200);
      expect((await listed(who)).apps).toHaveLength(0);
      expect((await appEvents(who.id)).at(-1)).toBe('app_disconnected');
    });

    it('to ask for more, are remembered with what was refused; ended by the merchant, they are not', async () => {
      const connectAndRefuse = async (refused = true): Promise<[Person, AppDocument, string]> => {
        const [who, client] = [await person({ stores: 2 }), app()];
        const { refresh_token } = await connect(who, client, { stores: [who.storeIds[1]] });
        if (refused) {
          await db.query(
            `INSERT INTO mcp_tool_calls (connection_id, tool, outcome, duration_ms)
             SELECT id, 'create_product', 'refused', 1 FROM mcp_connections WHERE user_id = $1`, [who.id]);
        }
        return [who, client, refresh_token];
      };

      const [who, client, token] = await connectAndRefuse();
      await handBack(client, token);
      expect((await listed(who)).apps).toEqual([]);
      expect(await currentGrant(who.id, client.client_id)).toEqual({
        live: false, scopes: READ, storeIds: [who.storeIds[1]], justRefused: ['products:write'] });
      await db.query(`UPDATE mcp_connections SET revoked_at = now() - interval '31 minutes' WHERE user_id = $1`, [who.id]);
      expect(await currentGrant(who.id, client.client_id)).toBeNull();

      const [merchant, unwanted] = await connectAndRefuse();
      const [{ id }] = (await listed(merchant)).apps;
      await disconnect(browser(merchant, 'DELETE'), { params: Promise.resolve({ id }) });
      expect(await currentGrant(merchant.id, unwanted.client_id)).toBeNull();

      // Signed out of the app and back in: nothing was refused, so nothing extra is offered ready ticked.
      const [other, plain, last] = await connectAndRefuse(false);
      await handBack(plain, last);
      expect(await currentGrant(other.id, plain.client_id)).toBeNull();
    });

    it('are left alone when another app sends them', async () => {
      const [who, client, thief] = [await person(), app(), app()];
      await connect(await person(), thief);
      const tokens = await connect(who, client);
      await handBack(thief, tokens.refresh_token);
      expect((await refresh(client, tokens.refresh_token)).status).toBe(200);
    });
  });

  describe('signing out everywhere else', () => {
    it.each([[true, 0], [false, 1]])('with apps too: %s', async (apps, left) => {
      const [who, client] = [await person(), app()];
      await connect(who, client);
      await openSession(who.id);
      const response = await endSessions(browser(who, 'DELETE', { others: true, apps }));
      expect(await response.json()).toMatchObject({ data: { ended: 1, apps: 1 - left } });
      expect((await listed(who)).apps).toHaveLength(left);
    });

    it('leaves a connected app working, since it does not depend on the browser', async () => {
      const [who, client] = [await person(), app()];
      const tokens = await connect(who, client);
      await db.query('DELETE FROM auth_sessions WHERE user_id = $1', [who.id]);
      expect(await works(tokens.access_token)).toBe(true);
      expect((await refresh(client, tokens.refresh_token)).status).toBe(200);
    });
  });
});
