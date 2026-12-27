/**
 * Who is making this request?
 *
 * Every authenticated surface asks here. A session is a row in `auth_sessions`, re-read on each
 * request together with the user and their store, so revoking a session, deactivating a user or
 * creating a store is visible on the very next call. The seven-day JWT this replaced knew about none
 * of them: a token survived both logout and account deactivation.
 *
 * Browsers send a cookie. The phone app sends a bearer token, and may name which of its owner's stores
 * it means.
 */

import { db } from '@/lib/database/connection';
import { isSameOriginRequest } from './request-origin';
import { readSessionToken, usesBearerToken } from './session-cookie';

/** The signed-in user, their store, and what this particular session has proved. */
export interface UserSession {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  storeId?: string;
  storeSlug?: string;
  storeName?: string;
  /** Row id in `auth_sessions`. Safe to show; it is not the credential. */
  sessionId: string;
  /** `users.is_admin`, as of this request. */
  isAdmin: boolean;
  /** When this session signed in. */
  signedInAt: Date;
  /** When this session last passed a second factor. */
  mfaVerifiedAt: Date | null;
}

interface SessionRow extends Record<string, unknown> {
  session_id: string;
  signed_in_at: Date;
  mfa_verified_at: Date | null;
  user_id: string;
  email: string;
  first_name: string;
  last_name: string;
  is_admin: boolean;
  store_id: string | null;
  store_slug: string | null;
  store_name: string | null;
}

/** Header the phone app names a store with. */
export const STORE_HEADER = 'x-store-id';

/**
 * Resolve a session from headers alone. For server components, which only ever read.
 *
 * API routes must use {@link getSessionFromRequest} or {@link requireAuth}, which also refuse
 * cross-site writes.
 *
 * @param headers - Request headers.
 * @returns The session, or `null`. No cookie means no query, so anonymous traffic costs nothing.
 */
export async function getSessionFromHeaders(headers: Headers): Promise<UserSession | null> {
  const token = readSessionToken(headers);
  if (!token) return null;

  // A named store this user does not own resolves to no store. Falling back to their oldest would
  // apply an edit meant for one shop to another.
  const named = usesBearerToken(headers) ? headers.get(STORE_HEADER) : null;

  const result = await db.query<SessionRow>(
    `SELECT se.id AS session_id, se.created_at AS signed_in_at, se.mfa_verified_at,
            u.id AS user_id, u.email, u.first_name, u.last_name, u.is_admin,
            s.id AS store_id, s.store_slug, s.store_name
       FROM auth_sessions se
       JOIN users u ON u.id = se.user_id AND u.is_active = TRUE
       LEFT JOIN LATERAL (
         SELECT id, store_slug, store_name FROM stores
          WHERE owner_id = u.id AND ($2::text IS NULL OR id::text = $2)
          ORDER BY created_at, id LIMIT 1
       ) s ON TRUE
      WHERE se.token = $1 AND se.expires_at > now()`,
    [token, named]
  );
  const row = result.rows[0];
  if (!row) return null;

  return {
    userId: row.user_id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    storeId: row.store_id ?? undefined,
    storeSlug: row.store_slug ?? undefined,
    storeName: row.store_name ?? undefined,
    sessionId: row.session_id,
    isAdmin: row.is_admin === true,
    signedInAt: new Date(row.signed_in_at),
    mfaVerifiedAt: row.mfa_verified_at ? new Date(row.mfa_verified_at) : null,
  };
}

/**
 * Resolve the session behind an API request.
 *
 * @param request - The incoming request.
 * @returns The session, or `null` when signed out or when this is a cross-site write.
 */
export async function getSessionFromRequest(request: Request): Promise<UserSession | null> {
  // A browser never attaches a bearer token on its own, so there is no cross-site write to refuse.
  if (!usesBearerToken(request.headers) && !isSameOriginRequest(request)) return null;
  return getSessionFromHeaders(request.headers);
}

/**
 * Require a signed-in user.
 *
 * @param request - The incoming request.
 * @returns The session.
 * @throws {Error} `'Authentication required'`, which callers match on to return a 401.
 */
export async function requireAuth(request: Request): Promise<UserSession> {
  const session = await getSessionFromRequest(request);
  if (!session) throw new Error('Authentication required');
  return session;
}

/**
 * Whether these headers belong to a store's own owner.
 *
 * @param headers - Request headers.
 * @param storeId - The store being viewed.
 * @returns `true` only for its signed-in owner. Any failure is "no".
 */
export async function isStoreOwner(headers: Headers, storeId: string): Promise<boolean> {
  try {
    const session = await getSessionFromHeaders(headers);
    if (!session) return false;
    if (session.storeId === storeId) return true;
    const owned = await db.query('SELECT 1 FROM stores WHERE id = $1 AND owner_id = $2', [
      storeId,
      session.userId,
    ]);
    return owned.rows.length > 0;
  } catch {
    return false;
  }
}
