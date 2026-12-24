/**
 * Which stores the public may see. One definition, so an unauthenticated route cannot forget half of
 * it: several checked `is_active` alone and served shops their owners had not published.
 */

import { storeSuspendedSql } from '@/lib/billing/grace';
import { db } from '@/lib/database/connection';

/**
 * SQL that is true for a store the public may see: switched on, published, and not past the grace
 * period for an unpaid subscription.
 *
 * @param stores - How the query refers to the `stores` table.
 * @returns A boolean SQL expression.
 */
export function publicStoreSql(stores: 'stores' | 's'): string {
  return `(${stores}.is_active = true AND ${stores}.is_public = true AND NOT ${storeSuspendedSql(stores)})`;
}

/** {@link publicStoreSql} for a query that reads `stores` unaliased. */
export const PUBLIC_STORE_SQL = publicStoreSql('stores');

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
