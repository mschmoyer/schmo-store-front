/**
 * Hands a finished Google sign-in from the browser to the phone app.
 *
 * Google refuses to sign anyone in inside an app's own web view, so the app opens the real `/login`
 * in the system's sign-in sheet. That leaves the session in the browser. A one-time code, bound to a
 * secret only the app holds (PKCE), carries it across, and the app gets a session of its own.
 */

import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { db } from '@/lib/database/connection';
import { recordSignIn, type EventSource } from './events';
import { MOBILE_SESSION_TTL_SECONDS, signBearerToken } from './session-cookie';

/** Where the app is waiting. Declared in `mobile/ios/App/App/AuthPlugin.swift` too. */
const APP_CALLBACK = 'rebelshops://auth';

/** The redirect follows at once, so this only has to cover a slow network. */
const CODE_TTL_SECONDS = 60;

/**
 * How recent the browser's sign-in must be. Without this, any app on the phone could open the sheet
 * and be handed a session for whoever was already signed in to Safari, with no one choosing to.
 */
const FRESH_SIGN_IN_MS = 5 * 60 * 1000;

const sha256 = (value: string, encoding: 'hex' | 'base64url'): string =>
  createHash('sha256').update(value).digest(encoding);

/**
 * Whether a value could be a PKCE S256 challenge.
 *
 * @param value - Candidate from the query string.
 * @returns `true` for 43 base64url characters.
 */
export function isChallenge(value: string | null): value is string {
  return value !== null && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/**
 * Whether the browser signed in just now, rather than some time before the app asked.
 *
 * @param signedInAt - When the browser's session began.
 * @returns `true` within five minutes.
 */
export function isFreshSignIn(signedInAt: Date): boolean {
  return Date.now() - signedInAt.getTime() < FRESH_SIGN_IN_MS;
}

/**
 * Issue a one-time code.
 *
 * @param userId - Who signed in.
 * @param challenge - The app's PKCE challenge.
 * @returns The address that opens the app with it.
 */
export async function issueMobileCode(userId: string, challenge: string): Promise<string> {
  const code = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO mobile_auth_codes (code_hash, user_id, code_challenge, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
    [sha256(code, 'hex'), userId, challenge, CODE_TTL_SECONDS]
  );
  return `${APP_CALLBACK}?code=${code}`;
}

/**
 * Trade a code for a session.
 *
 * @param code - From the callback address.
 * @param verifier - The secret behind the challenge.
 * @param source - Where the request came from.
 * @returns The bearer token, or `null` when the code is unknown, used, expired or not this app's.
 */
export async function redeemMobileCode(
  code: string,
  verifier: string,
  source: EventSource
): Promise<string | null> {
  // Deleted before the verifier is checked: a wrong guess uses the code up.
  const { rows } = await db.query<{ user_id: string; code_challenge: string; live: boolean }>(
    `DELETE FROM mobile_auth_codes c USING users u
      WHERE c.code_hash = $1 AND u.id = c.user_id AND u.is_active
      RETURNING c.user_id, c.code_challenge, c.expires_at > now() AS live`,
    [sha256(code, 'hex')]
  );
  const row = rows[0];
  if (!row?.live) return null;

  const presented = Buffer.from(sha256(verifier, 'base64url'));
  const expected = Buffer.from(row.code_challenge);
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;

  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at, ip_address, user_agent)
     VALUES ($1, $2, now() + make_interval(secs => $3), $4, $5)`,
    [row.user_id, token, MOBILE_SESSION_TTL_SECONDS, source.ip, source.userAgent]
  );
  await recordSignIn(row.user_id, source);
  return signBearerToken(token);
}
