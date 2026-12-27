/**
 * @jest-environment node
 */

/** Who gets past the door of `/mcp`: real tokens, a real key and a real connection, through the real route. */

jest.unmock('@/lib/database/connection');
jest.mock('../../platform/flags', () => ({ isFlagOn: jest.fn() }));

import { generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { DELETE, GET, HEAD, OPTIONS, POST } from '@/app/mcp/route';
import { db, getPool } from '@/lib/database/connection';
import { isFlagOn } from '@/lib/platform/flags';

process.env.JWT_SECRET ??= randomBytes(32).toString('hex');

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ORIGIN = 'http://localhost:3000';
const CLIENT = `https://claude.ai/test/${randomUUID()}`;
const userId = randomUUID();
const storeId = randomUUID();
const kid = randomUUID();
const flag = isFlagOn as unknown as {
  mockImplementation(answer: (key: string) => Promise<boolean>): void;
  mockResolvedValue(value: boolean): void;
  mockRejectedValue(error: Error): void;
};
const ours = generateKeyPairSync('ed25519');
const theirs = generateKeyPairSync('ed25519');
let connectionId: string;

const seconds = (offset = 0): number => Math.floor(Date.now() / 1000) + offset;
const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** An access token as the library issues them, with anything about it changed. */
function token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key: KeyObject = ours.privateKey): string {
  const body = [
    { alg: 'EdDSA', typ: 'at+jwt', kid, ...header },
    {
      iss: `${ORIGIN}/api/auth`, aud: `${ORIGIN}/mcp`, sub: userId, azp: CLIENT, client_id: CLIENT,
      scope: 'orders:read offline_access', iat: seconds(), exp: seconds(600), jti: randomUUID(), ...claims,
    },
  ].map(encode).join('.');
  return `${body}.${sign(null, Buffer.from(body), key).toString('base64url')}`;
}

const request = (headers: Record<string, string> = {}, body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'): Request =>
  new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body,
  });
const bearer = (value: string): Record<string, string> => ({ authorization: `Bearer ${value}` });

(isLocal ? describe : describe.skip)('/mcp', () => {
  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'M', 'M')`, [
      userId, `mcp-${userId}@example.test`]);
    await db.query(`INSERT INTO stores (id, owner_id, store_name, store_slug) VALUES ($1, $2, 'Door', $3)`, [
      storeId, userId, `door-${storeId}`]);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO mcp_connections (user_id, client_id, client_name, scopes, connected_at, expires_at)
       VALUES ($1, $2, 'Test', '{orders:read}', now() - interval '1 hour', now() + interval '1 day') RETURNING id`,
      [userId, CLIENT]);
    connectionId = rows[0].id;
    await db.query('INSERT INTO mcp_connection_stores (connection_id, store_id) VALUES ($1, $2)', [connectionId, storeId]);
    // Already past its date: still published for checking, but never picked for signing. A live one here would
    // be picked by the dev server sharing this database, which cannot read its private half.
    await db.query(
      `INSERT INTO jwks (id, "publicKey", "privateKey", "createdAt", "expiresAt", alg)
       VALUES ($1, $2, '"unused"', now() - interval '2 days', now() - interval '1 day', 'EdDSA')`,
      [kid, JSON.stringify(ours.publicKey.export({ format: 'jwk' }))]);
  });

  afterAll(async () => {
    await db.query('DELETE FROM jwks WHERE id = $1', [kid]);
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    await getPool().end();
  });

  beforeEach(() => flag.mockImplementation(async (key) => key === 'mcp_everyone'));

  it('lets a good token in', async () => {
    const response = await POST(request(bearer(token())));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toContain('"tools"');
  });

  it('sends an app with no token to sign in, asking only for the first permissions', async () => {
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const challenge = response.headers.get('www-authenticate');
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(challenge).toContain('scope="orders:read products:read reports:read"');
  });

  it.each<[string, () => Record<string, string>]>([
    ['meant for another server', () => bearer(token({ aud: 'https://other.example.com/mcp' }))],
    ['meant for the site and not for /mcp', () => bearer(token({ aud: ORIGIN }))],
    ['from another issuer', () => bearer(token({ iss: 'https://other.example.com' }))],
    ['past its time', () => bearer(token({ iat: seconds(-700), exp: seconds(-100) }))],
    ['with no app named', () => bearer(token({ azp: undefined }))],
    ['that is a session, signed with our own key', () => bearer(token({}, { typ: 'JWT' }))],
    ['with no type', () => bearer(token({}, { typ: undefined }))],
    ['signed by somebody else', () => bearer(token({}, {}, theirs.privateKey))],
    ['that is not signed', () => bearer(`${encode({ alg: 'none', typ: 'at+jwt' })}.${encode({ sub: userId })}.`)],
    ['that is not a token at all', () => bearer(randomUUID())],
    ['sent as a cookie', () => ({ cookie: `rebelshops.session_token=${token()}` })],
    ['for a person with no connection', () => bearer(token({ sub: randomUUID() }))],
    ['for an app with no connection', () => bearer(token({ azp: 'https://claude.ai/other' }))],
    ['from before the connection was opened', () => bearer(token({ iat: seconds(-7200) }))],
  ])('refuses a token %s with a 401 that starts sign-in', async (_name, headers) => {
    const response = await POST(request(headers()));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toMatch(/resource_metadata="[^"]+"/);
    expect(response.headers.get('www-authenticate')).toContain('scope="orders:read products:read reports:read"');
  });

  it('refuses a good token from the moment its connection ends', async () => {
    const good = token();
    expect((await POST(request(bearer(good)))).status).toBe(200);
    await db.query('UPDATE mcp_connections SET revoked_at = now() WHERE id = $1', [connectionId]);
    const response = await POST(request(bearer(good)));
    await db.query('UPDATE mcp_connections SET revoked_at = NULL WHERE id = $1', [connectionId]);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it.each([
    ['a page on another site', 'https://evil.example.com', 403],
    ['a page with no origin of its own', 'null', 403],
    ['a look-alike', 'https://claude.ai.example.com', 403],
    ['Claude', 'https://claude.ai', 200],
    ['this site', ORIGIN, 200],
  ])('answers a request naming %s as its origin with the right status', async (_name, origin, status) => {
    expect((await POST(request({ ...bearer(token()), origin }))).status).toBe(status);
  });

  it('refuses a body that is too large, whether or not it says so', async () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(300_000) } });
    // By its word alone, so before the token is even looked at.
    expect((await POST(request({ 'content-length': '300100' }))).status).toBe(413);
    expect((await POST(request(bearer(token()), big))).status).toBe(413);
  });

  it('says that only POST is answered', async () => {
    for (const handler of [GET, HEAD, DELETE]) {
      const response = await handler();
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST, OPTIONS');
    }
    const options = await OPTIONS();
    expect(options.status).toBe(204);
    expect(options.headers.get('allow')).toBe('POST, OPTIONS');
    expect(options.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('is not there at all while switched off', async () => {
    flag.mockResolvedValue(false);
    for (const answer of [POST(request(bearer(token()))), POST(request()), GET(), HEAD(), DELETE(), OPTIONS()]) {
      const response = await answer;
      expect(response.status).toBe(404);
      expect(response.headers.get('www-authenticate')).toBeNull();
    }
  });

  it('refuses a merchant while it is on for operators only', async () => {
    flag.mockImplementation(async (key) => key === 'mcp_operators');
    expect((await POST(request(bearer(token())))).status).toBe(401);
    await db.query('UPDATE users SET is_admin = TRUE WHERE id = $1', [userId]);
    const operator = await POST(request(bearer(token())));
    await db.query('UPDATE users SET is_admin = FALSE WHERE id = $1', [userId]);
    expect(operator.status).toBe(200);
  });

  it('does not throw away a good sign-in when the database is down', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    flag.mockRejectedValue(new Error('connect ECONNREFUSED "10.0.0.7"'));
    const response = await POST(request(bearer(token())));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(await response.text()).not.toContain('ECONNREFUSED');
    errors.mockRestore();
  });
});
