/**
 * What "new" means: orders placed after the last one the merchant marked reviewed.
 *
 * `stores.orders_reviewed_at` is a moment, and a moment cannot say on its own which orders were seen. An
 * order can take the same instant as the last one shown, or commit after it with an earlier time, because
 * `created_at` is when its transaction began. So a marker also carries how many orders there were when it
 * was made. If there are more up to that point by the time it is used, one has not been seen, and it is
 * refused.
 *
 * Times stay in the database throughout. JavaScript dates drop the microseconds.
 */

import { db } from '@/lib/database/connection';
import { findOrderId } from './orderDetail';

/** What marking did. */
export type ReviewResult =
  /** `moved` is false when orders up to there were already reviewed. */
  | { outcome: 'marked'; moved: boolean; orderNumber: string; stillNew: number }
  /** An order arrived that the marker does not account for. Nothing was changed. */
  | { outcome: 'more_arrived' }
  /** No order of this store's goes by that. Nothing was changed. */
  | { outcome: 'unknown_order' };

/**
 * Make the marker that says every order there is right now has been seen.
 *
 * Call it before reading the list, never after. An order that lands in between is then shown without being
 * covered by the marker, instead of covered without being shown.
 *
 * @param storeId - The tenant.
 * @returns The marker, such as `BCA-1016:27`, or null for a store with no orders.
 */
export async function reviewMarker(storeId: string): Promise<string | null> {
  const { rows } = await db.query<{ order_number: string; total: string }>(
    `SELECT o.order_number, COUNT(*) OVER () AS total
       FROM orders o
      WHERE o.store_id = $1 AND o.created_at IS NOT NULL
      ORDER BY o.created_at DESC, o.id DESC LIMIT 1`,
    [storeId]
  );
  return rows[0] ? `${rows[0].order_number}:${rows[0].total}` : null;
}

/**
 * Mark orders reviewed, up to and including one. This only ever moves forward.
 *
 * @param storeId - The tenant.
 * @param upTo - A marker from {@link reviewMarker}, or just an order number.
 * @returns What happened.
 */
export async function markOrdersReviewed(storeId: string, upTo: string): Promise<ReviewResult> {
  const marker = /^(.+):(\d{1,9})$/.exec(upTo.trim());
  const orderId = await findOrderId(storeId, marker ? marker[1] : upTo);
  if (!orderId) return { outcome: 'unknown_order' };

  const { rows } = await db.query<{ order_number: string; point: string; up_to: string; covered: boolean }>(
    // A newer order at the same instant was not asked about, so the point stops just short of both. This one
    // shows again, which is better than the other never showing.
    `SELECT o.order_number,
            (o.created_at - CASE WHEN EXISTS (
               SELECT 1 FROM orders t
                WHERE t.store_id = o.store_id AND t.created_at = o.created_at AND t.id > o.id)
             THEN INTERVAL '1 microsecond' ELSE INTERVAL '0' END)::text AS point,
            (SELECT COUNT(*) FROM orders b
              WHERE b.store_id = o.store_id AND b.created_at <= o.created_at) AS up_to,
            COALESCE(s.orders_reviewed_at >= o.created_at, FALSE) AS covered
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.store_id = $1 AND o.id = $2 AND o.created_at IS NOT NULL`,
    [storeId, orderId]
  );
  const target = rows[0];
  if (!target) return { outcome: 'unknown_order' };
  if (!target.covered && marker && Number(target.up_to) > Number(marker[2])) {
    return { outcome: 'more_arrived' };
  }

  const moved = await db.query(
    `UPDATE stores SET orders_reviewed_at = $2::timestamp
      WHERE id = $1 AND (orders_reviewed_at IS NULL OR orders_reviewed_at < $2::timestamp)`,
    [storeId, target.point]
  );
  const left = await db.query<{ still_new: string }>(
    `SELECT COUNT(*) AS still_new FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.store_id = $1 AND (s.orders_reviewed_at IS NULL OR o.created_at > s.orders_reviewed_at)`,
    [storeId]
  );
  return {
    outcome: 'marked',
    moved: (moved.rowCount ?? 0) > 0,
    orderNumber: target.order_number,
    stillNew: Number(left.rows[0]?.still_new ?? 0),
  };
}
