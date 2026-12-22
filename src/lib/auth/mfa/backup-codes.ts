/**
 * One-time backup codes, for when every other factor is lost.
 */

import { createHash, randomInt } from 'crypto';
import { db } from '@/lib/database/connection';

const CODE_COUNT = 10;
const CODE_LENGTH = 16;
/** No 0/O, 1/I/L or U: these get copied by hand off a printout. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Hash a code for storage. A plain hash is enough because a code carries about 78 bits of
 * randomness; it is deliberately not keyed, so rotating `JWT_SECRET` leaves this way back in intact.
 *
 * @param code - As typed: case, spaces and dashes are ignored.
 * @returns Hex SHA-256.
 */
function hashCode(code: string): string {
  return createHash('sha256').update(code.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
}

/**
 * Replace a user's backup codes.
 *
 * @param userId - Whose account.
 * @returns The new codes. This is the only time they exist in readable form.
 */
export async function regenerateBackupCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: CODE_COUNT }, () => {
    const raw = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    return raw.match(/.{4}/g)!.join('-');
  });

  await db.transaction(async (client) => {
    await client.query('DELETE FROM auth_backup_codes WHERE user_id = $1', [userId]);
    await client.query(
      'INSERT INTO auth_backup_codes (user_id, code_hash) SELECT $1, unnest($2::text[])',
      [userId, codes.map(hashCode)]
    );
  });
  return codes;
}

/**
 * Spend a backup code.
 *
 * @param userId - Whose account.
 * @param code - The code as typed.
 * @returns `true` exactly once per code.
 */
export async function spendBackupCode(userId: string, code: string): Promise<boolean> {
  const spent = await db.query(
    `UPDATE auth_backup_codes SET used_at = now()
      WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id`,
    [userId, hashCode(code)]
  );
  return spent.rows.length > 0;
}

/**
 * Discard a user's codes, once they have no factor left for the codes to stand in for.
 *
 * @param userId - Whose account.
 */
export async function deleteBackupCodes(userId: string): Promise<void> {
  await db.query('DELETE FROM auth_backup_codes WHERE user_id = $1', [userId]);
}
