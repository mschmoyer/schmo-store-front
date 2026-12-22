/**
 * What happens around a factor being added or removed, whichever kind it is.
 */

import { db } from '@/lib/database/connection';
import { recordAuthEvent, type AuthEvent, type EventSource } from '../events';
import type { UserSession } from '../session';
import { deleteBackupCodes, regenerateBackupCodes } from './backup-codes';
import { hasMfaEnrolled, markMfaVerified } from './policy';

/**
 * Finish adding a factor: trust this session, log it, and issue backup codes if there are none.
 *
 * @param session - The caller.
 * @param event - Which factor was added.
 * @param source - Where from.
 * @returns New backup codes to show once, or `null` when the account already had some.
 */
export async function afterFactorAdded(
  session: UserSession,
  event: Extract<AuthEvent, 'passkey_added' | 'totp_added'>,
  source: EventSource
): Promise<string[] | null> {
  await markMfaVerified(session);
  await recordAuthEvent(session.userId, event, source);
  const existing = await db.query('SELECT 1 FROM auth_backup_codes WHERE user_id = $1 LIMIT 1', [session.userId]);
  return existing.rows.length > 0 ? null : regenerateBackupCodes(session.userId);
}

/**
 * Finish removing a factor. Codes standing in for a factor that no longer exists are discarded.
 *
 * @param session - The caller.
 * @param event - Which factor was removed.
 * @param source - Where from.
 */
export async function afterFactorRemoved(
  session: UserSession,
  event: Extract<AuthEvent, 'passkey_removed' | 'totp_removed'>,
  source: EventSource
): Promise<void> {
  await recordAuthEvent(session.userId, event, source);
  if (!(await hasMfaEnrolled(session.userId))) await deleteBackupCodes(session.userId);
}
