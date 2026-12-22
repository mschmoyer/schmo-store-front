/**
 * Which stores the public may see. One definition, so an unauthenticated route cannot forget half of
 * it: several checked `is_active` alone and served shops their owners had not published.
 */

import { db } from '@/lib/database/connection';

/** SQL that is true for a store the public may see. Expects `stores` unaliased. */
export const PUBLIC_STORE_SQL = 'is_active = true AND is_public = true';

/**
 * Whether the public may see a store.
 *
 * @param storeId - The id a caller supplied. Anything that is not a store id is simply not public.
 * @returns True when the store exists, is active and is published.
 */
export async function isPublicStore(storeId: unknown): Promise<boolean> {
  if (typeof storeId !== 'string') return false;
  const result = await db.query(`SELECT 1 FROM stores WHERE id::text = $1 AND ${PUBLIC_STORE_SQL}`, [storeId]);
  return result.rows.length > 0;
}
