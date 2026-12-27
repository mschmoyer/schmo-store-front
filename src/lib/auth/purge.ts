/**
 * Daily removal of authentication rows that no longer mean anything.
 *
 * Nothing depends on this having run: every reader checks expiry itself. It bounds table growth, and
 * how long we hold people's IP addresses.
 */

import { db } from '@/lib/database/connection';

/** How long the audit trail is kept. */
const EVENT_RETENTION_DAYS = 365;

/**
 * Delete expired sessions, sign-in states, challenges and rate limits, and old audit events.
 *
 * @returns How many rows went, in total.
 */
export async function purgeExpiredAuth(): Promise<number> {
  let removed = 0;
  for (const statement of [
    'DELETE FROM auth_sessions WHERE expires_at <= now()',
    'DELETE FROM auth_verifications WHERE expires_at <= now()',
    'DELETE FROM auth_challenges WHERE expires_at <= now()',
    'DELETE FROM mobile_auth_codes WHERE expires_at <= now()',
    'DELETE FROM shipstation_oauth_attempts WHERE expires_at <= now()',
    'DELETE FROM rate_limits WHERE reset_at <= now()',
    `DELETE FROM auth_events WHERE created_at < now() - interval '${EVENT_RETENTION_DAYS} days'`,
  ]) {
    removed += (await db.query(statement)).rowCount ?? 0;
  }
  return removed;
}
