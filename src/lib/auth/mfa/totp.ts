/**
 * Authenticator-app codes (RFC 6238).
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { Secret, TOTP } from 'otpauth';
import { db } from '@/lib/database/connection';
import { deriveKey } from '../env';

const PERIOD_SECONDS = 30;

/**
 * Encrypt a TOTP secret, bound to its owner.
 *
 * The user id is authenticated alongside, so a row copied onto another account does not decrypt.
 *
 * @param secret - Base32 secret.
 * @param userId - Whose secret.
 * @returns `iv.tag.ciphertext`, base64url.
 */
function seal(secret: string, userId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey('totp/v1'), iv);
  cipher.setAAD(Buffer.from(userId));
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.');
}

/**
 * Reverse {@link seal}.
 *
 * @param sealed - Stored value.
 * @param userId - Whose secret.
 * @returns The base32 secret.
 */
function open(sealed: string, userId: string): string {
  const [iv, tag, body] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', deriveKey('totp/v1'), iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

/**
 * Describe a secret to the TOTP library.
 *
 * @param secret - Base32 secret.
 * @param email - Shown in the authenticator app.
 * @returns A configured generator.
 */
function generatorFor(secret: string, email: string): TOTP {
  return new TOTP({
    issuer: 'RebelShops',
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD_SECONDS,
    secret: Secret.fromBase32(secret),
  });
}

/**
 * Begin enrolment. The secret does nothing until {@link confirmTotp} sees a correct code.
 *
 * @param userId - Whose account.
 * @param email - Shown in the authenticator app.
 * @returns The secret and its `otpauth://` URI, or `null` when an app is already set up. Replacing
 *   it silently would let a half-finished enrolment lock someone out.
 */
export async function startTotp(
  userId: string,
  email: string
): Promise<{ secret: string; uri: string } | null> {
  const secret = new Secret({ size: 20 }).base32;
  const stored = await db.query(
    `INSERT INTO auth_totp (user_id, secret_encrypted) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE
        SET secret_encrypted = EXCLUDED.secret_encrypted, last_used_step = 0, created_at = now()
      WHERE auth_totp.confirmed_at IS NULL
     RETURNING user_id`,
    [userId, seal(secret, userId)]
  );
  return stored.rows.length > 0 ? { secret, uri: generatorFor(secret, email).toString() } : null;
}

/**
 * Check a code and burn its time step.
 *
 * @param userId - Whose account.
 * @param code - Six digits.
 * @param state - Whether to test the active secret or one awaiting confirmation.
 * @returns `true` once per code. The conditional update is what makes that hold when the same code
 *   arrives twice at once.
 */
async function burnCode(userId: string, code: string, state: 'confirmed' | 'pending'): Promise<boolean> {
  const wanted = state === 'confirmed' ? 'IS NOT NULL' : 'IS NULL';
  const result = await db.query<{ secret_encrypted: string }>(
    `SELECT secret_encrypted FROM auth_totp WHERE user_id = $1 AND confirmed_at ${wanted}`,
    [userId]
  );
  const sealed = result.rows[0]?.secret_encrypted;
  if (!sealed) return false;

  const now = Date.now();
  // One step either side, for a phone whose clock has drifted.
  const delta = generatorFor(open(sealed, userId), '').validate({ token: code, timestamp: now, window: 1 });
  if (delta === null) return false;

  const step = Math.floor(now / 1000 / PERIOD_SECONDS) + delta;
  const burned = await db.query(
    `UPDATE auth_totp SET last_used_step = $2, confirmed_at = COALESCE(confirmed_at, now())
      WHERE user_id = $1 AND last_used_step < $2 AND secret_encrypted = $3
      RETURNING user_id`,
    [userId, step, sealed]
  );
  return burned.rows.length > 0;
}

/**
 * Finish enrolment.
 *
 * @param userId - Whose account.
 * @param code - A code from the newly added app.
 * @returns Whether the app is now active.
 */
export function confirmTotp(userId: string, code: string): Promise<boolean> {
  return burnCode(userId, code, 'pending');
}

/**
 * Verify a code from an active authenticator app.
 *
 * @param userId - Whose account.
 * @param code - Six digits.
 * @returns Whether it was correct and unused.
 */
export function verifyTotp(userId: string, code: string): Promise<boolean> {
  return burnCode(userId, code, 'confirmed');
}

/**
 * Remove the authenticator app.
 *
 * @param userId - Whose account.
 * @returns Whether there was an active one.
 */
export async function removeTotp(userId: string): Promise<boolean> {
  const removed = await db.query<{ confirmed_at: Date | null }>(
    'DELETE FROM auth_totp WHERE user_id = $1 RETURNING confirmed_at',
    [userId]
  );
  return Boolean(removed.rows[0]?.confirmed_at);
}
