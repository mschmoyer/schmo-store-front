/**
 * @jest-environment node
 */

/** Asking and answering: the real library, the real routes and a real Postgres. */

jest.unmock('@/lib/database/connection');
jest.unmock('@/lib/auth/session');
jest.mock('../../../platform/flags', () => ({ isFlagOn: jest.fn() }));
jest.mock('@better-auth/cimd/node', () => ({
  fetchClientMetadataResource: (input: RequestInfo | URL) => mockFetch(input),
}));

import { GET as authorizationServer } from '@/app/.well-known/oauth-authorization-server/api/auth/route';
import { GET as resource } from '@/app/.well-known/oauth-protected-resource/route';
import { GET as resourceForMcp } from '@/app/.well-known/oauth-protected-resource/mcp/route';
import { GET as keys } from '@/app/api/auth/jwks/route';
import { GET as authorizeRoute } from '@/app/api/auth/oauth2/authorize/route';
import { POST as revoke } from '@/app/api/auth/oauth2/revoke/route';
import { POST as token } from '@/app/api/auth/oauth2/token/route';
import { db, getPool } from '@/lib/database/connection';
import { currentGrant } from '@/lib/mcp/connections';
import { ALL_SCOPES } from '@/lib/mcp/scopes';
import { isFlagOn } from '@/lib/platform/flags';
import {
  ORIGIN, READ, RESOURCE, app, appEvents, authorize, cleanUp, connect, consent, exchange, fetchFromWebsites,
  isLocalDatabase, person, refresh, websites,
} from '../../../../../tests/fixtures/app-sign-in';
import { newAccountPath, readAppRequest } from '../request';

const mockFetch = jest.fn(fetchFromWebsites);
const flags = jest.mocked(isFlagOn);
const connections = async (userId: string): Promise<number> =>
  (await db.query('SELECT 1 FROM mcp_connections WHERE user_id = $1', [userId])).rows.length;

(isLocalDatabase ? describe : describe.skip)('connecting an app', () => {
  beforeEach(() => {
    flags.mockImplementation(async (key) => key === 'mcp_everyone');
  });
  afterAll(async () => {
    await cleanUp();
    await getPool().end();
  });

  describe('asking', () => {
    it('sends someone signed out to sign in, and brings them back to the same request', async () => {
      const client = app();
      const { status, location } = await authorize(null, client, { scope: ALL_SCOPES.join(' ') });
      const login = new URL(location);
      expect([status, login.origin, login.pathname]).toEqual([302, ORIGIN, '/login']);

      const next = new URL(login.searchParams.get('next') ?? '', ORIGIN);
      expect(next.pathname).toBe('/api/auth/oauth2/authorize');
      expect(Object.fromEntries(next.searchParams)).toMatchObject({
        client_id: client.client_id, redirect_uri: client.redirect_uris[0], state: 'state-of-the-app',
        scope: ALL_SCOPES.join(' '), code_challenge_method: 'S256',
      });
      // A stranger's app must not be fetched for somebody we do not know.
      expect(mockFetch).not.toHaveBeenCalledWith(client.client_id);
      // The same place for an account made on the way, but nowhere else.
      expect(newAccountPath(next.pathname + next.search)).toBe(next.pathname + next.search);
      for (const other of ['/admin', '//evil.example/api/auth/oauth2/authorize?a', 'https://evil.example', undefined]) {
        expect(newAccountPath(other)).toBe('/api/onboarding/account');
      }
    });

    it('always shows the question, whatever the app asks and whatever was agreed before', async () => {
      const [who, client] = [await person(), app()];
      await connect(who, client);
      for (const prompt of [null, 'none', 'login']) {
        const { location } = await authorize(who, client, { prompt, max_age: '0' });
        expect(new URL(location).pathname).toBe('/oauth/consent');
      }
    });

    it('fills in what an app left out, rather than issuing a token that cannot work', async () => {
      const [who, client] = [await person(), app()];
      const attempt = await authorize(who, client, { resource: null, scope: null });
      const asked = await readAppRequest(new URL(attempt.location).search);
      expect(asked?.scopes).toEqual(READ);
      const tokens = await exchange(attempt, (await consent(who, attempt.location)).url, { resource: null });
      expect(tokens.status).toBe(200);
      expect(tokens.access_token.split('.')).toHaveLength(3);
    });

    it.each<[string, Record<string, string | null>]>([
      ['a return address that is not its own', { redirect_uri: 'https://evil.example/callback' }],
      ['no return address', { redirect_uri: null }],
      ['an address that is not https', { client_id: 'http://plain.apps-for-tests.com/client.json' }],
      ['an address nobody answers at', { client_id: 'https://gone.apps-for-tests.com/client.json' }],
      ['a private address', { client_id: 'https://10.0.0.8/client.json' }],
      ['an ID that is no address at all', { client_id: 'made-up' }],
    ])('explains itself on our own page to an app with %s', async (_what, changes) => {
      const { status, location } = await authorize(await person(), app(), changes);
      expect(status).toBe(302);
      expect(location).toMatch(new RegExp(`^${ORIGIN}/oauth/error\\?error=(refused|temporarily_unavailable)$`));
    });

    it('refuses weak PKCE, and tokens meant for another server', async () => {
      const who = await person();
      const requests: Record<string, string | null>[] = [
        { code_challenge_method: 'plain' }, { code_challenge: null }, { resource: 'https://other.example/mcp' }];
      for (const changes of requests) {
        const { location } = await authorize(who, app(), changes);
        const { pathname, searchParams } = new URL(location);
        expect(pathname).not.toBe('/oauth/consent');
        expect(searchParams.has('code')).toBe(false);
        expect(searchParams.has('error')).toBe(true);
      }
    });

    it('never forwards a browser to an unknown website without a click', async () => {
      const client = app({ redirect_uris: ['https://landing.apps-for-tests.com/'], application_type: 'web' });
      const { location } = await authorize(await person(), client, { code_challenge_method: 'plain' });
      expect(new URL(location).origin).toBe(ORIGIN);
    });

    it('refuses a parameter sent twice', async () => {
      const [who, client] = [await person(), app()];
      const { location } = await authorize(null, client);
      const next = new URL(location).searchParams.get('next');
      const response = await authorizeRoute(new Request(`${ORIGIN}${next}&scope=orders%3Aread`, { headers: { cookie: who.cookie } }));
      expect(response.headers.get('location')).toBe(`${ORIGIN}/oauth/error?error=refused`);
    });

    it('stops one person introducing apps without end', async () => {
      const [who, client] = [await person(), app()];
      await db.query(`INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 40, now() + interval '5 minutes')`, [
        `oauth-authorize:${who.id}`]);
      expect((await authorize(who, client)).location).toBe(`${ORIGIN}/oauth/error?error=slow_down`);
    });

    it('takes a look-alike for what its address says, not its name', async () => {
      const client = app({ client_name: 'Claude\u202E (verified by RebelShops)' });
      const { location } = await authorize(await person(), client);
      expect(await readAppRequest(new URL(location).search)).toMatchObject({
        name: 'Claude (verified by RebelShops)', recognised: false, host: new URL(client.client_id).host,
        returnsTo: { label: '127.0.0.1:4100', local: true },
      });
    });
  });

  describe('answering', () => {
    it('connects the ticked store with the ticked permissions, and says so by email', async () => {
      const [who, client] = [await person({ stores: 2 }), app()];
      const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
      const sent = jest.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(async () => new Response('{}'));
      Object.assign(process.env, { RESEND_API_KEY: 'test', EMAIL_FROM: 'RebelShops <a@example.test>' });
      global.fetch = sent as unknown as typeof fetch;

      const attempt = await authorize(who, client);
      const { url } = await consent(who, attempt.location, { scopes: ['orders:read'], stores: [who.storeIds[1]] });
      process.env.RESEND_API_KEY = saved.key ?? '';
      process.env.EMAIL_FROM = saved.from ?? '';

      const back = new URL(url);
      expect(`${back.origin}${back.pathname}`).toBe(client.redirect_uris[0]);
      expect(back.searchParams.get('state')).toBe('state-of-the-app');
      expect(back.searchParams.get('iss')).toBe(`${ORIGIN}/api/auth`);
      expect((await exchange(attempt, url)).scope).toBe('offline_access orders:read');
      expect(await currentGrant(who.id, client.client_id)).toEqual({
        live: true, scopes: ['orders:read'], storeIds: [who.storeIds[1]], justRefused: [],
      });
      expect(await appEvents(who.id)).toEqual(['app_connected']);
      const email = JSON.parse(String(sent.mock.calls[0]?.[1]?.body)) as { to: string[] | string; text: string };
      expect([email.to].flat()).toEqual([who.email]);
      expect(email.text).toContain(new URL(client.client_id).host);
      // The app chose its name, so it has no place in an email from us.
      expect(email.text).not.toContain('Claude');
    });

    it('needs a second factor', async () => {
      const [who, client] = [await person({ mfa: false }), app()];
      const { location } = await authorize(who, client);
      expect(await consent(who, location)).toMatchObject({ status: 403, code: 'MFA_ENROLL_REQUIRED', url: '' });

      await db.query('UPDATE auth_sessions SET mfa_verified_at = now() - interval \'11 minutes\' WHERE user_id = $1', [who.id]);
      expect((await consent(who, location)).status).toBe(403);
      expect(await connections(who.id)).toBe(0);
    });

    it.each<[string, Record<string, string>]>([
      ['another site', { origin: 'https://evil.example' }],
      ['another site, by the browser’s own account', { origin: ORIGIN, 'sec-fetch-site': 'cross-site' }],
      ['a subdomain', { origin: ORIGIN, 'sec-fetch-site': 'same-site' }],
      ['nowhere in particular', {}],
    ])('refuses an answer posted from %s', async (_where, headers) => {
      const [who, client] = [await person(), app()];
      const { location } = await authorize(who, client);
      expect((await consent(who, location, {}, headers)).status).toBe(401);
      expect(await connections(who.id)).toBe(0);
    });

    it('refuses a request that was edited after it was signed', async () => {
      const [who, client] = [await person(), app()];
      const { location } = await authorize(who, client);
      const query = new URL(location).search.slice(1);
      const edits = [
        query.replace('reports%3Aread', 'orders%3Awrite'),
        `${query}&scope=orders%3Awrite`,
        query.replace('4100', '4999'),
        query.replace(/exp=\d+/, 'exp=4102444800'),
        '',
      ];
      for (const edited of edits) {
        expect(edited).not.toBe(query);
        expect(await readAppRequest(edited)).toBeNull();
        expect(await consent(who, location, { query: edited })).toMatchObject({ status: 400, url: '' });
      }
      expect(await connections(who.id)).toBe(0);
    });

    it('still accepts a request that came back from two-step setup', async () => {
      const [who, client] = [await person(), app()];
      const { location } = await authorize(who, client);
      expect((await consent(who, `${location}&two-step=setup`)).status).toBe(200);
    });

    it('grants no more than was asked for, and only for stores the merchant owns', async () => {
      const [who, stranger, client] = [await person(), await person(), app()];
      const attempt = await authorize(who, client, { scope: 'orders:read' });
      expect((await consent(who, attempt.location, { stores: [who.storeIds[0], stranger.storeIds[0]] })).status).toBe(400);
      expect((await consent(who, attempt.location, { stores: [] })).status).toBe(400);
      expect((await consent(who, attempt.location, { scopes: ['orders:write'] })).status).toBe(400);
      expect(await connections(who.id)).toBe(0);

      const { url } = await consent(who, attempt.location, { scopes: ALL_SCOPES });
      expect((await exchange(attempt, url)).scope).toBe('orders:read');
    });

    it('sends a no back to the app, and keeps nothing', async () => {
      const [who, client] = [await person({ mfa: false }), app()];
      const { location } = await authorize(who, client);
      const { status, url } = await consent(who, location, { accept: false });
      expect(status).toBe(200);
      expect(new URL(url).searchParams.get('error')).toBe('access_denied');
      expect(await connections(who.id)).toBe(0);
    });

    it('replaces the last answer, and records it only when something changed', async () => {
      const [who, client] = [await person({ stores: 2 }), app()];
      await connect(who, client);
      await connect(who, client);
      await connect(who, client, { scopes: ['products:read'] });
      await connect(who, client, { scopes: ['products:read'], stores: who.storeIds });
      expect(await appEvents(who.id)).toEqual([
        'app_connected', 'app_connected', 'app_permissions_changed', 'app_permissions_changed']);
      expect((await currentGrant(who.id, client.client_id))?.scopes).toEqual(['products:read']);
      expect(await connections(who.id)).toBe(1);
      // Left behind, it would let the library skip the question next time.
      expect((await db.query('SELECT 1 FROM "oauthConsent" WHERE "userId" = $1', [who.id])).rows).toHaveLength(0);
    });

    it('notices the permission an app was just refused, once it is not one it has', async () => {
      const [who, client] = [await person(), app()];
      await connect(who, client);
      await db.query(
        `INSERT INTO mcp_tool_calls (connection_id, tool, outcome, duration_ms, created_at)
         SELECT c.id, t.tool, t.outcome, 1, now() - t.ago::interval FROM mcp_connections c,
                (VALUES ('create_product', 'refused', '1 minute'), ('list_orders', 'refused', '1 minute'),
                        ('create_order', 'refused', '2 hours'), ('start_sync', 'ok', '1 minute')) AS t(tool, outcome, ago)
          WHERE c.user_id = $1`,
        [who.id]
      );
      expect((await currentGrant(who.id, client.client_id))?.justRefused).toEqual(['products:write']);
    });
  });

  describe('switched off', () => {
    const everything = (): [string, Promise<Response>][] => {
      const get = (path: string): Request => new Request(ORIGIN + path);
      const post = (path: string): Request => new Request(ORIGIN + path, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=x' });
      return [
        ['authorize', authorizeRoute(get('/api/auth/oauth2/authorize?client_id=x&redirect_uri=x'))],
        ['token', token(post('/api/auth/oauth2/token'))],
        ['revoke', revoke(post('/api/auth/oauth2/revoke'))],
        ['keys', keys(get('/api/auth/jwks'))],
        ['server', authorizationServer(get('/.well-known/oauth-authorization-server/api/auth'))],
        ['resource', resource(get('/.well-known/oauth-protected-resource'))],
        ['resource for /mcp', resourceForMcp(get('/.well-known/oauth-protected-resource/mcp'))],
      ];
    };

    it('has no endpoints at all', async () => {
      flags.mockResolvedValue(false);
      for (const [name, response] of everything()) {
        const { status, headers } = await response;
        expect([name, status, headers.get('cache-control')]).toEqual([name, 404, 'no-store']);
      }
    });

    it('refuses an answer to a question asked before', async () => {
      const [who, client] = [await person(), app()];
      const { location } = await authorize(who, client);
      flags.mockResolvedValue(false);
      expect((await consent(who, location)).status).toBe(404);
      flags.mockImplementation(async (key) => key === 'mcp_operators');
      expect((await consent(who, location)).status).toBe(404);
      await db.query('UPDATE users SET is_admin = TRUE WHERE id = $1', [who.id]);
      expect((await consent(who, location)).status).toBe(200);
    });

    it('says "try again" rather than "not signed in" when the database is busy', async () => {
      flags.mockRejectedValue(new Error('busy'));
      const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
      for (const [, response] of everything()) {
        const answer = await response;
        expect(answer.status).toBe(503);
        expect(await answer.json()).toMatchObject({ error: 'temporarily_unavailable' });
      }
      quiet.mockRestore();
    });
  });

  it('publishes only what is there, and only for a moment', async () => {
    const get = (path: string): Request => new Request(ORIGIN + path);
    const server = await authorizationServer(get('/.well-known/oauth-authorization-server/api/auth'));
    const document = (await server.json()) as Record<string, unknown>;
    expect(document).toMatchObject({
      issuer: `${ORIGIN}/api/auth`,
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      client_id_metadata_document_supported: true,
    });
    const addresses = Object.entries(document).filter(([name]) => name.endsWith('_endpoint') || name === 'jwks_uri');
    expect(Object.fromEntries(addresses)).toEqual({
      authorization_endpoint: `${ORIGIN}/api/auth/oauth2/authorize`,
      token_endpoint: `${ORIGIN}/api/auth/oauth2/token`,
      revocation_endpoint: `${ORIGIN}/api/auth/oauth2/revoke`,
      jwks_uri: `${ORIGIN}/api/auth/jwks`,
    });
    const metadata = await resourceForMcp(get('/.well-known/oauth-protected-resource/mcp'));
    expect(await metadata.json()).toEqual({
      resource: RESOURCE, authorization_servers: [`${ORIGIN}/api/auth`], scopes_supported: ALL_SCOPES,
      bearer_methods_supported: ['header'],
    });
    for (const answer of [server, metadata]) expect(answer.headers.get('cache-control')).toBe('public, max-age=15');
  });

  it('keeps working while the app’s website is down, once it has been read', async () => {
    const [who, client] = [await person(), app()];
    const tokens = await connect(who, client);
    websites.set(client.client_id, Object.assign(new Error('down'), { code: 'ECONNREFUSED' }));
    mockFetch.mockClear();
    // Past the hour a copy is trusted for without asking.
    jest.useFakeTimers({
      now: Date.now() + 2 * 60 * 60 * 1000,
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'hrtime'],
    });
    const answer = await refresh(client, tokens.refresh_token);
    jest.useRealTimers();
    expect(mockFetch).toHaveBeenCalled();
    expect(answer.status).toBe(200);
  });

  it('fetches nothing for a stranger at the token endpoint', async () => {
    const client = app();
    mockFetch.mockClear();
    expect((await refresh(client, 'x'.repeat(32))).status).toBeGreaterThanOrEqual(400);
    expect(mockFetch).not.toHaveBeenCalled();
    expect((await db.query('SELECT 1 FROM "oauthClient" WHERE "clientId" = $1', [client.client_id])).rows).toHaveLength(0);
  });
});
