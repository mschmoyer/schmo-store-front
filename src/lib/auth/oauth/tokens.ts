/**
 * The refresh tokens the library keeps, as far as we need to look at them.
 *
 * It rotates and checks them itself. It does not know that a connection has ended, and it does not say when
 * a used one comes back, so the token and revoke routes ask here first.
 */

import { createHash } from 'crypto';
import { db } from '@/lib/database/connection';

/** How long a connection lasts, however much it is used. The library would extend it for ever. */
export const CONNECTION_DAYS = 90;

/**
 * How codes and refresh tokens are stored. Given to the library, so both sides always agree.
 *
 * @param token - The raw value.
 * @returns Its SHA-256. The values are 32 random letters, so nothing slower is needed.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

/** A refresh token somebody sent. */
export interface PresentedToken {
  id: string;
  userId: string;
  clientId: string;
  /** Already exchanged for a newer one, or handed back. Seeing it again means there are two copies. */
  spent: boolean;
  /** Whether the connection it belongs to is live and its owner active. */
  connected: boolean;
}

/**
 * Look a refresh token up without using it.
 *
 * @param token - The raw value.
 * @returns What it is, or `null` when it is not one of ours.
 */
export async function findRefreshToken(token: string): Promise<PresentedToken | null> {
  const { rows } = await db.query<PresentedToken & Record<string, unknown>>(
    `SELECT t.id, t."userId", t."clientId", t.revoked IS NOT NULL AS spent,
            EXISTS (SELECT 1 FROM mcp_connections c JOIN users u ON u.id = c.user_id AND u.is_active
                     WHERE c.user_id = t."userId" AND c.client_id = t."clientId"
                       AND c.revoked_at IS NULL AND c.expires_at > now()) AS connected
       FROM "oauthRefreshToken" t WHERE t.token = $1`,
    [hashToken(token)]
  );
  return rows[0] ?? null;
}

/**
 * Whether a refresh token is still stored.
 *
 * @param id - Its row.
 * @returns `false` once it has been deleted.
 */
export async function refreshTokenExists(id: string): Promise<boolean> {
  return (await db.query('SELECT 1 FROM "oauthRefreshToken" WHERE id = $1', [id])).rows.length > 0;
}

/**
 * Whether an app could still get a new access token for somebody.
 *
 * @param userId - Whose store.
 * @param clientId - The app. Every copy of Claude Code is one app.
 * @returns `true` while at least one refresh token is unused and in date.
 */
export async function hasUsableRefreshToken(userId: string, clientId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM "oauthRefreshToken"
      WHERE "userId" = $1 AND "clientId" = $2 AND revoked IS NULL AND "expiresAt" > now() LIMIT 1`,
    [userId, clientId]
  );
  return rows.length > 0;
}
