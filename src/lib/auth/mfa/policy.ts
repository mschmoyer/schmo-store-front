/**
 * When a second factor is required, and what the caller is told when it is missing.
 *
 * Google proves who is signing in; it does not say whether they used two-step verification, and it
 * says nothing about whoever is holding the cookie an hour later. So anything that could move a
 * merchant's money or expose a credential asks again, against a factor we hold ourselves.
 */

import { NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import type { UserSession } from '../session';

/** How long one check covers sensitive actions. Long enough for a form, short enough for a theft. */
export const STEP_UP_WINDOW_MS = 10 * 60 * 1000;

/** The operator console is worked in all day, so it is asked for once per working day. */
export const PLATFORM_MFA_WINDOW_MS = 12 * 60 * 60 * 1000;

/** How fresh a Google sign-in must be to enrol a first factor. */
export const ENROLL_WINDOW_MS = 15 * 60 * 1000;

/** Machine-readable reasons, which the client turns into the right dialog. */
export type MfaDenialCode =
  /** They have a factor and need to use it. */
  | 'MFA_REQUIRED'
  /** They have none yet and need to set one up. */
  | 'MFA_ENROLL_REQUIRED'
  /** They have none, and signed in too long ago to be trusted to add the first. */
  | 'REAUTH_REQUIRED';

const MESSAGES: Record<MfaDenialCode, string> = {
  MFA_REQUIRED: 'Confirm it’s you to continue.',
  MFA_ENROLL_REQUIRED: 'Set up two-step verification to continue.',
  REAUTH_REQUIRED: 'Sign in with Google again to change your security settings.',
};

/**
 * Whether a session passed a second factor recently enough.
 *
 * @param session - The caller.
 * @param windowMs - How recent counts.
 * @returns `true` when a check still covers this session.
 */
export function hasRecentMfa(session: UserSession, windowMs: number): boolean {
  return session.mfaVerifiedAt !== null && Date.now() - session.mfaVerifiedAt.getTime() < windowMs;
}

/**
 * Whether a user has a usable second factor. Backup codes do not count: they are a way back in, and
 * cannot be created without a real factor.
 *
 * @param userId - Whose account.
 * @returns `true` with at least one passkey or a confirmed authenticator app.
 */
export async function hasMfaEnrolled(userId: string): Promise<boolean> {
  const result = await db.query<{ enrolled: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM auth_passkeys WHERE user_id = $1)
         OR EXISTS (SELECT 1 FROM auth_totp WHERE user_id = $1 AND confirmed_at IS NOT NULL) AS enrolled`,
    [userId]
  );
  return result.rows[0]?.enrolled === true;
}

/**
 * Decide whether a sensitive action may proceed.
 *
 * @param session - The caller.
 * @param windowMs - How recent a check must be.
 * @returns `null` to proceed, or why not.
 */
export async function checkStepUp(
  session: UserSession,
  windowMs: number = STEP_UP_WINDOW_MS
): Promise<MfaDenialCode | null> {
  if (hasRecentMfa(session, windowMs)) return null;
  return (await hasMfaEnrolled(session.userId)) ? 'MFA_REQUIRED' : 'MFA_ENROLL_REQUIRED';
}

/**
 * Decide whether this session may add a factor.
 *
 * Adding one is as sensitive as using one. Without a factor to check against, the best evidence is a
 * fresh trip through Google, which a stolen cookie cannot make.
 *
 * @param session - The caller.
 * @returns `null` to proceed, or why not.
 */
export async function checkCanEnroll(session: UserSession): Promise<MfaDenialCode | null> {
  if (await hasMfaEnrolled(session.userId)) {
    return hasRecentMfa(session, STEP_UP_WINDOW_MS) ? null : 'MFA_REQUIRED';
  }
  return Date.now() - session.signedInAt.getTime() < ENROLL_WINDOW_MS ? null : 'REAUTH_REQUIRED';
}

/**
 * The response for a refused action.
 *
 * @param code - Why.
 * @returns A 403 carrying `code`.
 */
export function mfaDenied(code: MfaDenialCode): NextResponse {
  return NextResponse.json({ success: false, error: MESSAGES[code], code }, { status: 403 });
}

/**
 * Guard a sensitive route.
 *
 * @param session - The caller.
 * @returns A response to return immediately, or `null` to proceed.
 */
export async function requireStepUp(session: UserSession): Promise<NextResponse | null> {
  const denial = await checkStepUp(session);
  return denial ? mfaDenied(denial) : null;
}

/**
 * Stamp a session as having just passed a second factor.
 *
 * @param session - The caller.
 */
export async function markMfaVerified(session: UserSession): Promise<void> {
  await db.query(
    'UPDATE auth_sessions SET mfa_verified_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2',
    [session.sessionId, session.userId]
  );
}
