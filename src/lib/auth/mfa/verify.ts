/**
 * Checking a typed code, with a limit on guesses.
 */

import { clearRateLimit, consumeRateLimit } from '../rate-limit';
import type { EventSource } from '../events';
import type { UserSession } from '../session';
import { recordAuthEvent } from '../events';
import { spendBackupCode } from './backup-codes';
import { confirmTotp, verifyTotp } from './totp';

/** The result of a typed code. */
export type CodeCheck = { ok: true } | { ok: false; retryAfterSeconds?: number };

/** Whose code is being checked, and from which session. */
export type CodeHolder = Pick<UserSession, 'userId' | 'sessionId'>;

const DAY = 24 * 60 * 60;

/**
 * Count an attempt against this session's limits, then the account's.
 *
 * Five per five minutes stops a burst; the daily caps stop a patient one. A session runs out at 15 so
 * that a stolen one cannot spend the account's 45 and lock the owner out. More sessions still do not
 * mean unlimited guesses, and attempts a session was already refused never reach the account's count.
 *
 * @param who - The account and the session guessing.
 * @param source - Where the attempt came from.
 * @returns Seconds to wait, or `null` to proceed.
 */
async function countAttempt(who: CodeHolder, source: EventSource): Promise<number | null> {
  const burst = await consumeRateLimit(`mfa:burst:${who.sessionId}`, 5, 5 * 60);
  if (!burst.ok) return burst.retryAfterSeconds;

  const daily = await consumeRateLimit(`mfa:daily:${who.sessionId}`, 15, DAY);
  if (!daily.ok) {
    // Once, on the attempt that crosses the line, so the alert cannot be used to flood an inbox.
    if (daily.count === 16) await recordAuthEvent(who.userId, 'mfa_locked', source);
    return daily.retryAfterSeconds;
  }

  const account = await consumeRateLimit(`mfa:account:${who.userId}`, 45, DAY);
  return account.ok ? null : account.retryAfterSeconds;
}

/**
 * Check a typed authenticator or backup code.
 *
 * @param who - The account and session. A `UserSession` fits.
 * @param code - As typed. Six digits is an authenticator code; anything else is a backup code.
 * @param source - Where the attempt came from.
 * @param purpose - `'verify'` for step-up; `'enroll'` to confirm a new authenticator app.
 * @returns Whether it was accepted, and how long to wait when out of attempts.
 */
export async function checkCode(
  who: CodeHolder,
  code: string,
  source: EventSource,
  purpose: 'verify' | 'enroll' = 'verify'
): Promise<CodeCheck> {
  const { userId, sessionId } = who;
  const wait = await countAttempt(who, source);
  if (wait !== null) return { ok: false, retryAfterSeconds: wait };

  const digits = code.replace(/\s/g, '');
  const isTotp = /^\d{6}$/.test(digits);
  let ok: boolean;
  if (purpose === 'enroll') {
    ok = isTotp && (await confirmTotp(userId, digits));
  } else if (isTotp) {
    ok = await verifyTotp(userId, digits);
  } else {
    ok = await spendBackupCode(userId, code);
    if (ok) await recordAuthEvent(userId, 'backup_code_used', source);
  }

  if (!ok) {
    await recordAuthEvent(userId, 'mfa_failed', source, { purpose });
    return { ok: false };
  }
  await Promise.all(
    [`mfa:burst:${sessionId}`, `mfa:daily:${sessionId}`, `mfa:account:${userId}`].map(clearRateLimit)
  );
  return { ok: true };
}
