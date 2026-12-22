/**
 * @jest-environment node
 */

/** Second factors, against a real database: codes work once, guessing is limited, sessions die. */

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { Secret, TOTP } from 'otpauth';
import { GET as mfaStatus } from '@/app/api/auth/mfa/route';
import { DELETE as deleteTotp, POST as startTotp, PUT as confirmTotp } from '@/app/api/auth/mfa/totp/route';
import { POST as verify } from '@/app/api/auth/mfa/verify/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { DELETE as endSession } from '@/app/api/auth/sessions/route';
import { db, getPool } from '@/lib/database/connection';
import { getSessionFromHeaders } from '../session';
import { sessionCookieName, setSessionCookie } from '../session-cookie';
import { NextResponse } from 'next/server';

const ORIGIN = 'http://localhost:3000';
const users: string[] = [];

/** Create a user, optionally signed in some minutes ago. */
async function newUser(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'M', 'F') RETURNING id`,
    [`mfa-${randomUUID()}@example.test`]
  );
  users.push(rows[0].id);
  return rows[0].id;
}

/** Open a session and return its `Cookie` header. */
async function openSession(userId: string, minutesAgo = 0): Promise<string> {
  const token = randomUUID();
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at, created_at)
     VALUES ($1, $2, now() + interval '1 day', now() - make_interval(mins => $3))`,
    [userId, token, minutesAgo]
  );
  const response = setSessionCookie(NextResponse.json({}), token);
  return `${sessionCookieName()}=${encodeURIComponent(response.cookies.get(sessionCookieName())?.value ?? '')}`;
}

type Handler = (request: NextRequest) => Promise<Response>;

/** Call a route as a signed-in browser. */
async function call(
  handler: Handler,
  cookie: string,
  method = 'GET',
  body?: unknown,
  headers: Record<string, string> = { origin: ORIGIN }
): Promise<{ status: number; body: Record<string, never> & { data?: Record<string, never>; code?: string } }> {
  const response = await handler(
    new NextRequest(`${ORIGIN}/api/x`, {
      method,
      headers: { host: 'localhost:3000', cookie, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  );
  return { status: response.status, body: await response.json() };
}

/** The code an authenticator app shows, `steps` half-minutes from now. */
function codeFor(secret: string, steps = 0): string {
  return new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: Date.now() + steps * 30_000 });
}

/** Set up an authenticator app. */
async function enroll(cookie: string): Promise<{ secret: string; backupCodes: string[] }> {
  const started = await call(startTotp, cookie, 'POST');
  const secret = started.body.data?.secret as unknown as string;
  const confirmed = await call(confirmTotp, cookie, 'PUT', { code: codeFor(secret, -1) });
  expect(confirmed.status).toBe(200);
  return { secret, backupCodes: confirmed.body.data?.backupCodes as unknown as string[] };
}

beforeAll(() => {
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
});

afterAll(async () => {
  await db.query(
    `DELETE FROM rate_limits WHERE split_part(key, ':', 3) IN (
       SELECT unnest($1::text[]) UNION SELECT id::text FROM auth_sessions WHERE user_id = ANY($1::uuid[]))`,
    [users]
  );
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
  await getPool().end();
});

describe('an authenticator app', () => {
  it('accepts each code once, even from another session', async () => {
    const user = await newUser();
    const { secret } = await enroll(await openSession(user));
    const [one, two] = [await openSession(user), await openSession(user)];

    const code = codeFor(secret);
    expect((await call(verify, one, 'POST', { code })).status).toBe(200);
    expect((await call(verify, two, 'POST', { code })).status).not.toBe(200);
  });

  it('lets exactly one of two simultaneous uses of a code through', async () => {
    const user = await newUser();
    const { secret } = await enroll(await openSession(user));
    const cookies = await Promise.all([openSession(user), openSession(user)]);
    const code = codeFor(secret);
    const results = await Promise.all(cookies.map((cookie) => call(verify, cookie, 'POST', { code })));
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
  });

  it('does not count until it is confirmed', async () => {
    const user = await newUser();
    const cookie = await openSession(user);
    await call(startTotp, cookie, 'POST');
    expect((await call(mfaStatus, cookie)).body.data).toMatchObject({ totp: false });
  });

  it('is stored encrypted', async () => {
    const user = await newUser();
    const { secret } = await enroll(await openSession(user));
    const { rows } = await db.query<{ secret_encrypted: string }>(
      'SELECT secret_encrypted FROM auth_totp WHERE user_id = $1',
      [user]
    );
    expect(rows[0].secret_encrypted).not.toContain(secret);
  });

  it('cannot be added, replaced or removed by a session without a second factor', async () => {
    const user = await newUser();
    await enroll(await openSession(user));
    const stolen = await openSession(user);
    expect((await call(startTotp, stolen, 'POST')).body.code).toBe('MFA_REQUIRED');
    expect((await call(deleteTotp, stolen, 'DELETE')).body.code).toBe('MFA_REQUIRED');
  });

  it('cannot be added by an old session on an unprotected account', async () => {
    const user = await newUser();
    const old = await openSession(user, 60);
    expect((await call(startTotp, old, 'POST')).body.code).toBe('REAUTH_REQUIRED');
  });
});

describe('guessing', () => {
  it('stops being answered after a few wrong codes, even with the right one', async () => {
    const user = await newUser();
    const { secret } = await enroll(await openSession(user));
    const cookie = await openSession(user);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await call(verify, cookie, 'POST', { code: '000000' })).status);
    expect(statuses).toContain(429);
    expect((await call(verify, cookie, 'POST', { code: codeFor(secret) })).status).toBe(429);
    // A thief who burns their own session's attempts must not lock the owner out of theirs.
    expect((await call(verify, await openSession(user), 'POST', { code: codeFor(secret) })).status).toBe(200);
  });

  it('has a limit for the account too, so more sessions are not unlimited guesses', async () => {
    const user = await newUser();
    const { secret } = await enroll(await openSession(user));
    for (let session = 0; session < 9; session += 1) {
      const cookie = await openSession(user);
      for (let i = 0; i < 5; i += 1) await call(verify, cookie, 'POST', { code: '000000' });
    }
    expect((await call(verify, await openSession(user), 'POST', { code: codeFor(secret) })).status).toBe(429);
  });
});

describe('backup codes', () => {
  it('work once each', async () => {
    const user = await newUser();
    const { backupCodes } = await enroll(await openSession(user));
    expect(new Set(backupCodes).size).toBe(backupCodes.length);
    const cookie = await openSession(user);
    expect((await call(verify, cookie, 'POST', { code: backupCodes[0] })).status).toBe(200);
    expect((await call(verify, cookie, 'POST', { code: backupCodes[0] })).status).not.toBe(200);
    expect((await call(mfaStatus, cookie)).body.data).toMatchObject({ backupCodesRemaining: backupCodes.length - 1 });
  });

  it('belong to one account', async () => {
    const { backupCodes } = await enroll(await openSession(await newUser()));
    const other = await newUser();
    await enroll(await openSession(other));
    expect((await call(verify, await openSession(other), 'POST', { code: backupCodes[0] })).status).not.toBe(200);
  });
});

describe('sessions', () => {
  const signedIn = (cookie: string): Promise<unknown> => getSessionFromHeaders(new Headers({ cookie }));

  it('end at sign-out, so a copied cookie is worthless', async () => {
    const cookie = await openSession(await newUser());
    await expect(signedIn(cookie)).resolves.not.toBeNull();
    await call(logout, cookie, 'POST');
    await expect(signedIn(cookie)).resolves.toBeNull();
  });

  it('end the moment an account is disabled', async () => {
    const user = await newUser();
    const cookie = await openSession(user);
    await db.query('UPDATE users SET is_active = FALSE WHERE id = $1', [user]);
    await expect(signedIn(cookie)).resolves.toBeNull();
  });

  it('can be ended elsewhere without ending this one', async () => {
    const user = await newUser();
    const [here, there] = [await openSession(user), await openSession(user)];
    expect((await call(endSession, here, 'DELETE', { others: true })).status).toBe(200);
    await expect(signedIn(there)).resolves.toBeNull();
    await expect(signedIn(here)).resolves.not.toBeNull();
  });

  it('cannot be ended by another account', async () => {
    const victim = await newUser();
    const cookie = await openSession(victim);
    const { rows } = await db.query<{ id: string }>('SELECT id FROM auth_sessions WHERE user_id = $1', [victim]);
    await call(endSession, await openSession(await newUser()), 'DELETE', { id: rows[0].id });
    await expect(signedIn(cookie)).resolves.not.toBeNull();
  });

  it('do not lend their authority to another site', async () => {
    const cookie = await openSession(await newUser());
    const result = await call(startTotp, cookie, 'POST', {}, { origin: 'https://evil.example' });
    // Treated as signed out, so every route is covered by the check it already makes.
    expect(result.status).toBe(401);
  });
});
