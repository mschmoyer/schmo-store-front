/**
 * Daily removal of authentication rows that no longer mean anything.
 *
 * Nothing depends on this having run: every reader checks expiry itself. It bounds table growth, and
 * how long we hold people's IP addresses.
 */

import { db } from '@/lib/database/connection';
import { deleteLapsedQuotes } from '@/lib/billing/manual-orders';
import { purgeToolCalls } from '@/lib/mcp/calls';

/** How long the audit trail is kept. */
const EVENT_RETENTION_DAYS = 365;

/** How long an ended connection is kept, as long as the calls it made. */
const CONNECTION_RETENTION_DAYS = 90;

/** How long an app nobody connected is remembered. It is read from its own site again if it comes back. */
const UNUSED_APP_DAYS = 7;

const sql = (statement: string) => async (): Promise<number> => (await db.query(statement)).rowCount ?? 0;

/** Each on its own, by the name it is logged under. */
const STEPS: Record<string, () => Promise<number>> = {
  sessions: sql('DELETE FROM auth_sessions WHERE expires_at <= now()'),
  'sign-in states': sql('DELETE FROM auth_verifications WHERE expires_at <= now()'),
  challenges: sql('DELETE FROM auth_challenges WHERE expires_at <= now()'),
  'ShipStation attempts': sql('DELETE FROM shipstation_oauth_attempts WHERE expires_at <= now()'),
  'rate limits': sql('DELETE FROM rate_limits WHERE reset_at <= now()'),
  events: sql(`DELETE FROM auth_events WHERE created_at < now() - interval '${EVENT_RETENTION_DAYS} days'`),
  // A connection that ran out while its app was idle never got its own clean-up, so its tokens go here.
  'app refresh tokens': sql(
    `DELETE FROM "oauthRefreshToken" t
      WHERE t."expiresAt" <= now()
         OR NOT EXISTS (SELECT 1 FROM mcp_connections c
                         WHERE c.user_id = t."userId" AND c.client_id = t."clientId"
                           AND c.revoked_at IS NULL AND c.expires_at > now())`
  ),
  'app access tokens': sql('DELETE FROM "oauthAccessToken" WHERE "expiresAt" <= now()'),
  'app assertions': sql('DELETE FROM "oauthClientAssertion" WHERE "expiresAt" <= now()'),
  // Ours replaces it the moment it is written. One left over is from an answer that failed half way.
  'app consents': sql(`DELETE FROM "oauthConsent" WHERE "createdAt" < now() - interval '1 day'`),
  connections: sql(
    `DELETE FROM mcp_connections
      WHERE least(coalesce(revoked_at, expires_at), expires_at) < now() - interval '${CONNECTION_RETENTION_DAYS} days'`
  ),
  // Only apps we read from the web ourselves; one with no discovery source was put there by hand.
  'unused apps': sql(
    `DELETE FROM "oauthClient" a
      WHERE a."clientDiscoveryId" IS NOT NULL AND a."updatedAt" < now() - interval '${UNUSED_APP_DAYS} days'
        AND NOT EXISTS (SELECT 1 FROM mcp_connections c
                         WHERE c.client_id = a."clientId" AND c.revoked_at IS NULL AND c.expires_at > now())`
  ),
  'app calls': purgeToolCalls,
  'manual order previews': deleteLapsedQuotes,
};

/**
 * Delete everything past its time: sign-ins, audit events, and what connected apps left behind.
 *
 * One failing step does not stop the others, or a single bad table would let every other one grow.
 *
 * @returns How many rows went, in total.
 * @throws After every step has had its turn, naming those that failed, so the job is not reported as done.
 */
export async function purgeExpiredAuth(): Promise<number> {
  let removed = 0;
  const failed: string[] = [];
  for (const [name, step] of Object.entries(STEPS)) {
    try {
      removed += await step();
    } catch (error) {
      console.error(`[auth] could not purge ${name}:`, error);
      failed.push(name);
    }
  }
  if (failed.length > 0) throw new Error(`Could not purge ${failed.join(', ')}`);
  return removed;
}
