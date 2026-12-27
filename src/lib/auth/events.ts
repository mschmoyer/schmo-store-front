/**
 * The auth audit log, and the emails that tell an owner something happened to their account.
 *
 * The alert is the control that works when the others did not: whoever hijacks an account can click
 * through the UI, but cannot stop the owner's inbox from saying so.
 */

import { db } from '@/lib/database/connection';
import { sendEmail } from '@/lib/email/send';
import { getAuthOrigin } from './env';

/** Everything recorded in `auth_events`. */
export type AuthEvent =
  | 'signed_in'
  | 'signed_out'
  | 'mfa_reset_by_operator'
  | 'google_linked'
  | 'session_revoked'
  | 'other_sessions_revoked'
  | 'mfa_verified'
  | 'mfa_failed'
  | 'mfa_locked'
  | 'passkey_added'
  | 'passkey_removed'
  | 'totp_added'
  | 'totp_removed'
  | 'backup_codes_generated'
  | 'backup_code_used'
  | 'stripe_connect_started'
  | 'stripe_disconnected'
  | 'shipstation_credentials_changed'
  | 'shipstation_disconnected'
  | 'app_connected'
  | 'app_permissions_changed'
  | 'app_disconnected'
  | 'app_token_replayed';

/**
 * Events worth an email, phrased as the end of "Someone …". Routine ones only go in the log.
 *
 * `{host}` is where an app comes from. Never what it calls itself: that would put a stranger's words in an
 * email from us.
 */
const ALERTS: Partial<Record<AuthEvent, string>> = {
  google_linked: 'connected a Google account to your store login',
  mfa_locked: 'entered too many wrong security codes on your account',
  passkey_added: 'added a passkey to your account',
  passkey_removed: 'removed a passkey from your account',
  totp_added: 'added an authenticator app to your account',
  totp_removed: 'removed the authenticator app from your account',
  backup_codes_generated: 'generated new backup codes for your account',
  backup_code_used: 'used one of your backup codes',
  stripe_connect_started: 'opened Stripe payout setup for your store',
  stripe_disconnected: 'disconnected Stripe from your store',
  shipstation_credentials_changed: 'changed the ShipStation connection for your store',
  shipstation_disconnected: 'disconnected ShipStation from your store',
  app_connected: 'connected an app ({host}) to your store',
  // Every copy of Claude Code is one app, so this is also what a stranger's laptop would cause.
  app_permissions_changed: 'changed what a connected app ({host}) may do with your store',
  app_token_replayed: 'reused an old sign-in of a connected app ({host}), so we disconnected it',
};

/** Where an event came from. */
export interface EventSource {
  ip: string | null;
  userAgent: string | null;
}

/**
 * Describe where a request came from.
 *
 * @param headers - Request headers.
 * @returns Client IP and user agent. Vercel overwrites `x-forwarded-for`, so its first entry is
 *   trustworthy there; elsewhere it is a hint.
 */
export function sourceOf(headers: Headers): EventSource {
  return {
    ip: headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip'),
    userAgent: headers.get('user-agent')?.slice(0, 500) ?? null,
  };
}

/**
 * Email the account owner about something done on their account.
 *
 * @param userId - Whose account.
 * @param action - What happened, completing "Someone …".
 * @param source - Where it came from.
 */
async function alertOwner(userId: string, action: string, source: EventSource): Promise<void> {
  const result = await db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
  const to = result.rows[0]?.email;
  if (!to) return;

  await sendEmail({
    to,
    subject: 'Security alert for your RebelShops account',
    text: [
      `Someone ${action}.`,
      '',
      `When: ${new Date().toUTCString()}`,
      `IP address: ${source.ip ?? 'unknown'}`,
      `Browser: ${source.userAgent ?? 'unknown'}`,
      '',
      'If this was you, there is nothing to do.',
      '',
      `If it was not, secure your Google account first, then sign out every other session at ${getAuthOrigin()}/admin/security.`,
    ].join('\n'),
  });
}

/**
 * Record an event, and alert the owner when it is one they would want to know about.
 *
 * Best-effort: failing to write a log line must not undo the thing it describes.
 *
 * @param userId - Whose account.
 * @param event - What happened.
 * @param source - Where it came from.
 * @param metadata - Extra facts. Never a credential, code or token.
 */
export async function recordAuthEvent(
  userId: string,
  event: AuthEvent,
  source: EventSource,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO auth_events (user_id, event, ip_address, user_agent, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, event, source.ip, source.userAgent, JSON.stringify(metadata)]
    );
    const action = ALERTS[event];
    if (action) await alertOwner(userId, action.replace('{host}', String(metadata.host ?? 'unknown')), source);
  } catch (error) {
    console.error(`[auth] could not record ${event}:`, error);
  }
}

/**
 * Record a sign-in, alerting when it comes from a browser this account has not used before.
 *
 * @param userId - Who signed in.
 * @param source - Where from.
 */
export async function recordSignIn(userId: string, source: EventSource): Promise<void> {
  try {
    const seen = await db.query<{ any_before: boolean; same_browser: boolean }>(
      `SELECT count(*) > 0 AS any_before,
              coalesce(bool_or(user_agent IS NOT DISTINCT FROM $2), false) AS same_browser
         FROM auth_events WHERE user_id = $1 AND event = 'signed_in'`,
      [userId, source.userAgent]
    );
    await db.query('UPDATE users SET last_login = now() WHERE id = $1', [userId]);
    await recordAuthEvent(userId, 'signed_in', source);
    // Not on the first ever sign-in: that is the merchant, creating the account.
    if (seen.rows[0]?.any_before && !seen.rows[0].same_browser) {
      await alertOwner(userId, 'signed in to your account from a browser we have not seen before', source);
    }
  } catch (error) {
    console.error('[auth] could not record sign-in:', error);
  }
}
