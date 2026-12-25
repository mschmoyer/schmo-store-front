/**
 * @jest-environment node
 */

/**
 * Google sign-in, through the real library and a real database. Only Google's own server is faked.
 *
 * Every case is something an attacker or an unlucky merchant would actually hit: an address someone
 * else registered first, a second Google account claiming the same address, a disabled account.
 */

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET as callback } from '@/app/api/auth/callback/google/route';
import { POST as start } from '@/app/api/auth/google/route';
import { db, getPool } from '@/lib/database/connection';
import { getSessionFromHeaders } from '../session';
import { readSessionToken } from '../session-cookie';

const ORIGIN = 'http://localhost:3000';
const IP = `198.51.100.${Math.floor(Math.random() * 250)}`;
const emails: string[] = [];
const realFetch = global.fetch;

interface GoogleProfile {
  sub: string;
  email: string;
  email_verified: boolean;
  given_name?: string;
  family_name?: string;
}

/** A fresh address, removed afterwards. */
function newEmail(): string {
  const email = `google-${randomUUID()}@example.test`;
  emails.push(email);
  return email;
}

/** An ID token as Google's token endpoint returns it. The signature is not checked there: TLS is. */
function idToken(profile: GoogleProfile): string {
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = { ...profile, iss: 'https://accounts.google.com', aud: 'client', iat: now, exp: now + 3600 };
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.c2ln`;
}

/**
 * Go to Google and come back.
 *
 * @returns Where the browser lands and the cookies it now holds.
 */
async function signInWithGoogle(
  profile: GoogleProfile,
  { next, dropState = false }: { next?: string; dropState?: boolean } = {}
): Promise<{ location: string; cookie: string }> {
  const started = await start(
    new NextRequest(`${ORIGIN}/api/auth/google`, {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: ORIGIN, 'x-forwarded-for': IP, 'content-type': 'application/json' },
      body: JSON.stringify({ next }),
    })
  );
  expect(started.status).toBe(200);
  const google = new URL(((await started.json()) as { url: string }).url);
  expect(google.host).toBe('accounts.google.com');
  expect(google.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`);
  expect(google.searchParams.get('code_challenge')).toBeTruthy();

  global.fetch = jest.fn(async (input: unknown) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('https://oauth2.googleapis.com/token')) throw new Error(`Unexpected request to ${url}`);
    return Response.json({ access_token: 'at', token_type: 'Bearer', expires_in: 3600, id_token: idToken(profile) });
  }) as unknown as typeof fetch;

  const jar = started.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
  const response = await callback(
    new Request(`${ORIGIN}/api/auth/callback/google?code=c&state=${google.searchParams.get('state')}`, {
      headers: { host: 'localhost:3000', 'x-forwarded-for': IP, ...(dropState ? {} : { cookie: jar.join('; ') }) },
    })
  );
  expect(response.status).toBe(302);
  return {
    location: response.headers.get('location') ?? '',
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; '),
  };
}

const profileFor = (email: string): GoogleProfile => ({
  sub: randomUUID(),
  email,
  email_verified: true,
  given_name: 'Ada',
  family_name: 'Lovelace',
});

beforeAll(() => {
  process.env.GOOGLE_CLIENT_ID = 'client';
  process.env.GOOGLE_CLIENT_SECRET = 'secret';
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
});

afterEach(() => {
  global.fetch = realFetch;
});

afterAll(async () => {
  await db.query('DELETE FROM users WHERE email = ANY($1::text[])', [emails]);
  await db.query('DELETE FROM rate_limits WHERE key LIKE $1', [`%${IP}%`]);
  await getPool().end();
});

describe('signing in with Google', () => {
  it('creates an account, sends it to the wizard, and sets a cookie our own code accepts', async () => {
    const email = newEmail();
    const { location, cookie } = await signInWithGoogle(profileFor(email));

    expect(location).toContain('/api/onboarding/account');
    // The library writes this cookie and `session-cookie.ts` reads it. They must agree on the format.
    expect(readSessionToken(new Headers({ cookie }))).toBeTruthy();
    await expect(getSessionFromHeaders(new Headers({ cookie }))).resolves.toMatchObject({
      email,
      firstName: 'Ada',
      lastName: 'Lovelace',
      isAdmin: false,
      mfaVerifiedAt: null,
    });
  });

  it('keeps no Google tokens', async () => {
    const email = newEmail();
    await signInWithGoogle(profileFor(email));
    const { rows } = await db.query(
      `SELECT access_token, refresh_token, id_token FROM auth_accounts a JOIN users u ON u.id = a.user_id WHERE u.email = $1`,
      [email]
    );
    expect(rows).toEqual([{ access_token: null, refresh_token: null, id_token: null }]);
  });

  it('returns someone who has been here before to where they were going', async () => {
    const profile = profileFor(newEmail());
    await signInWithGoogle(profile);
    const { location } = await signInWithGoogle(profile, { next: '/admin/orders' });
    expect(location).toMatch(/\/admin\/orders$/);
  });

  it('brings someone an app sent back to that app’s request, new account or not', async () => {
    const request = new URLSearchParams({
      response_type: 'code',
      client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
      redirect_uri: 'http://127.0.0.1:41999/callback',
      scope: 'offline_access orders:read',
      state: 'a~b*c',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      resource: `${ORIGIN}/mcp`,
    });
    const next = `/api/auth/oauth2/authorize?${request}`;
    const profile = profileFor(newEmail());
    for (const visit of ['first', 'second']) {
      const { location } = await signInWithGoogle(profile, { next });
      const landed = new URL(location, ORIGIN);
      expect([visit, landed.origin, landed.pathname]).toEqual([visit, ORIGIN, '/api/auth/oauth2/authorize']);
      expect(Object.fromEntries(landed.searchParams)).toEqual(Object.fromEntries(request));
    }
  });

  it('follows the Google account, not the address, once linked', async () => {
    const profile = profileFor(newEmail());
    await signInWithGoogle(profile);
    const { cookie } = await signInWithGoogle({ ...profile, email: `renamed-${profile.email}` });
    emails.push(`renamed-${profile.email}`);
    await expect(getSessionFromHeaders(new Headers({ cookie }))).resolves.toMatchObject({ email: profile.email });
  });
});

describe('taking over an account from the password era', () => {
  it('kills the old password and every session opened before the owner proved who they are', async () => {
    const email = newEmail();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1, 'old', 'Squatter', 'X') RETURNING id`,
      [email]
    );
    await db.query(
      `INSERT INTO auth_sessions (user_id, token, expires_at, created_at)
       VALUES ($1, $2, now() + interval '1 day', now() - interval '1 hour')`,
      [rows[0].id, randomUUID()]
    );

    const { cookie } = await signInWithGoogle(profileFor(email));

    const user = await db.query('SELECT password_hash, email_verified FROM users WHERE id = $1', [rows[0].id]);
    expect(user.rows[0]).toEqual({ password_hash: null, email_verified: true });
    const sessions = await db.query('SELECT 1 FROM auth_sessions WHERE user_id = $1', [rows[0].id]);
    expect(sessions.rows).toHaveLength(1);
    await expect(getSessionFromHeaders(new Headers({ cookie }))).resolves.toMatchObject({ userId: rows[0].id });
  });
});

describe('refusing', () => {
  /** Assert a refused sign-in left no session behind. */
  const expectRefused = (result: { location: string; cookie: string }, code: string): void => {
    expect(result.location).toContain('/login');
    expect(result.location).toContain(`error=${code}`);
    expect(readSessionToken(new Headers({ cookie: result.cookie }))).toBeNull();
  };

  it('an address Google has not verified', async () => {
    const email = newEmail();
    expectRefused(await signInWithGoogle({ ...profileFor(email), email_verified: false }), 'email_not_verified');
    expect((await db.query('SELECT 1 FROM users WHERE email = $1', [email])).rows).toHaveLength(0);
  });

  it('an unverified address that matches an existing account', async () => {
    const email = newEmail();
    await db.query(`INSERT INTO users (email, first_name, last_name) VALUES ($1, 'A', 'B')`, [email]);
    const result = await signInWithGoogle({ ...profileFor(email), email_verified: false });
    expect(result.location).toMatch(/\/login\?.*error=/);
    expect(readSessionToken(new Headers({ cookie: result.cookie }))).toBeNull();
  });

  it('a second Google account claiming a linked address', async () => {
    const email = newEmail();
    await signInWithGoogle(profileFor(email));
    expectRefused(await signInWithGoogle(profileFor(email)), 'different_google_account');
  });

  it('a disabled account', async () => {
    const profile = profileFor(newEmail());
    await signInWithGoogle(profile);
    await db.query('UPDATE users SET is_active = FALSE WHERE email = $1', [profile.email]);
    expectRefused(await signInWithGoogle(profile), 'account_disabled');
  });

  it('a callback from a browser that did not start the sign-in', async () => {
    const email = newEmail();
    const result = await signInWithGoogle(profileFor(email), { dropState: true });
    expect(result.location).toContain('error=');
    expect((await db.query('SELECT 1 FROM users WHERE email = $1', [email])).rows).toHaveLength(0);
  });

  it('to start from another site', async () => {
    const response = await start(
      new NextRequest(`${ORIGIN}/api/auth/google`, { method: 'POST', headers: { origin: 'https://evil.example' } })
    );
    expect(response.status).toBe(403);
  });
});
