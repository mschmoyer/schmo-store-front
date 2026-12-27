/**
 * `/api/auth/dev-login` — sign in without Google, on a developer's machine only.
 *
 * See {@link isDevLoginEnabled}. In a built artefact its first condition is the literal `false`, so
 * this route is a 404 that no environment variable can change.
 */

import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { isDevLoginEnabled } from '@/lib/auth/env';
import { recordSignIn, sourceOf } from '@/lib/auth/events';
import { newAccountPath } from '@/lib/auth/oauth/request';
import { isSameOriginRequest, safeReturnPath } from '@/lib/auth/request-origin';
import { readBody } from '@/lib/auth/route';
import { SESSION_TTL_SECONDS, setSessionCookie } from '@/lib/auth/session-cookie';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** @returns The same 404 an unknown route gives. */
const notFound = (): NextResponse => NextResponse.json({ error: 'Not found' }, { status: 404 });

/**
 * List accounts to sign in as.
 *
 * @returns Seeded users, with their store when they have one.
 */
export async function GET(): Promise<NextResponse> {
  if (!isDevLoginEnabled()) return notFound();
  const users = await db.query(
    `SELECT DISTINCT ON (u.email) u.email, u.is_admin AS "isAdmin", s.store_name AS "storeName"
       FROM users u LEFT JOIN stores s ON s.owner_id = u.id
      WHERE u.is_active ORDER BY u.email, s.created_at LIMIT 50`
  );
  return NextResponse.json({ success: true, users: users.rows });
}

/**
 * Sign in as anyone, creating them first if need be, exactly as a first Google sign-in would.
 *
 * @param request - JSON body: `email`; optional `next`; optional `mfa: true` to skip the second factor.
 * @returns `{ url }` to continue to, with a real session cookie.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isDevLoginEnabled()) return notFound();
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ success: false, error: 'Request refused' }, { status: 403 });
  }

  const body = await readBody(request);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return NextResponse.json({ success: false, error: 'Enter an email address.' }, { status: 400 });
  }

  const upserted = await db.query<{ id: string; is_active: boolean; created: boolean }>(
    `INSERT INTO users (email, first_name, last_name, display_name, email_verified, is_active)
     VALUES ($1, $2, 'Developer', $3, TRUE, TRUE)
     ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
     RETURNING id, is_active, xmax = 0 AS created`,
    [email, email.split('@')[0].slice(0, 80), `${email.split('@')[0]} Developer`]
  );
  const user = upserted.rows[0];
  if (!user.is_active) {
    return NextResponse.json({ success: false, error: 'That account is disabled.' }, { status: 403 });
  }

  const token = randomBytes(32).toString('base64url');
  const source = sourceOf(request.headers);
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at, ip_address, user_agent, mfa_verified_at)
     VALUES ($1, $2, now() + make_interval(secs => $3), $4, $5, CASE WHEN $6 THEN now() END)`,
    [user.id, token, SESSION_TTL_SECONDS, source.ip, source.userAgent, body.mfa === true]
  );
  await recordSignIn(user.id, source);

  const url = user.created ? newAccountPath(body.next) : safeReturnPath(body.next, '/admin');
  return setSessionCookie(NextResponse.json({ success: true, url }), token);
}
