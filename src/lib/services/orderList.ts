/**
 * The one query behind every list of orders: the admin's screen and a connected assistant.
 *
 * Shared so that "held", "late" and "not in ShipStation" cannot come to mean two things.
 */

import { db } from '@/lib/database/connection';
import {
  AGEING_THRESHOLD_DAYS,
  NOT_IN_SHIPSTATION_SQL,
  ORDER_HAS_ACTIVE_PRODUCT_SQL,
  ORDER_HELD_SQL,
  ORDER_LIST_SELECT,
  ORDER_STATUSES,
  ORDER_UNSHIPPED_STATUSES,
  type OrderListRow,
} from './orders';

/** What a list of orders can be narrowed to. */
export interface OrderListFilters {
  /**
   * A stored status, or `unshipped` (`pending` and `processing`), `held` or `not_in_shipstation`. Anything
   * else narrows nothing.
   */
  status?: string;
  /** Only unshipped orders older than {@link AGEING_THRESHOLD_DAYS}. */
  lateOnly?: boolean;
  /** Leave out orders whose products are all inactive. */
  activeProductsOnly?: boolean;
  /** Part of an order number, tracking number, name or email. `%` and `_` are wildcards unless escaped. */
  search?: string;
  /** Match order and tracking numbers only, for a reader who may not learn who bought what. */
  searchNumbersOnly?: boolean;
  /** First day, `YYYY-MM-DD`, in the database's time zone. */
  from?: string;
  /** Last day, included. */
  to?: string;
  /** Only orders after the store's review marker. */
  newOnly?: boolean;
}

/** Which page, and in what order. */
export interface OrderListPage {
  limit: number;
  offset: number;
  /** `queue`: unshipped first, oldest first, then the rest newest first. */
  order: 'queue' | 'newest';
}

/** Both end on the id, so orders placed at the same instant keep their place from one page to the next. */
const ORDER_BY: Record<OrderListPage['order'], string> = {
  // Oldest-unshipped-first is the ordering that matches the job: the thing that has been waiting longest is
  // the thing to deal with.
  queue: `CASE WHEN o.status IN ('pending', 'processing') THEN 0 ELSE 1 END,
          CASE WHEN o.status IN ('pending', 'processing') THEN o.created_at END ASC,
          o.created_at DESC, o.id DESC`,
  newest: 'o.created_at DESC NULLS LAST, o.id DESC',
};

/**
 * Read one page of a store's orders.
 *
 * @param storeId - The tenant.
 * @param filters - What to narrow to.
 * @param page - Which page, and in what order.
 * @returns The rows, and how many match in all.
 */
export async function listOrders(
  storeId: string,
  filters: OrderListFilters,
  page: OrderListPage
): Promise<{ rows: OrderListRow[]; total: number }> {
  const conditions = ['o.store_id = $1'];
  const params: unknown[] = [storeId];
  const bind = (value: unknown): string => `$${params.push(value)}`;
  const { status } = filters;

  if (filters.activeProductsOnly) conditions.push(ORDER_HAS_ACTIVE_PRODUCT_SQL);

  if (status === 'unshipped') {
    conditions.push(`o.status = ANY(${bind(ORDER_UNSHIPPED_STATUSES)}::text[])`);
  } else if (status === 'not_in_shipstation') {
    conditions.push(NOT_IN_SHIPSTATION_SQL);
  } else if (status === 'held') {
    conditions.push(ORDER_HELD_SQL);
  } else if (status && ORDER_STATUSES.includes(status)) {
    conditions.push(`o.status = ${bind(status)}`);
  }

  if (filters.lateOnly) {
    conditions.push(
      `o.status = ANY(${bind(ORDER_UNSHIPPED_STATUSES)}::text[])
       AND o.created_at < CURRENT_DATE - ${bind(AGEING_THRESHOLD_DAYS)}::int`
    );
  }

  if (filters.search) {
    const term = bind(`%${filters.search}%`);
    const customer = `OR o.customer_email ILIKE ${term}
      OR (o.customer_first_name || ' ' || o.customer_last_name) ILIKE ${term}`;
    conditions.push(
      `(o.order_number ILIKE ${term} OR o.tracking_number ILIKE ${term}
        ${filters.searchNumbersOnly ? '' : customer})`
    );
  }

  if (filters.from) conditions.push(`o.created_at >= ${bind(filters.from)}::date`);
  if (filters.to) conditions.push(`o.created_at < ${bind(filters.to)}::date + 1`);

  if (filters.newOnly) {
    // Compared here and never in JavaScript, whose dates drop the microseconds that tell two orders apart.
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM stores s WHERE s.id = o.store_id AND o.created_at <= s.orders_reviewed_at)`
    );
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const [count, rows] = await Promise.all([
    db.query<{ total: string }>(`SELECT COUNT(*) AS total FROM orders o ${where}`, params),
    db.query<OrderListRow>(
      `${ORDER_LIST_SELECT}
       ${where}
       GROUP BY o.id
       ORDER BY ${ORDER_BY[page.order]}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, page.limit, page.offset]
    ),
  ]);
  return { rows: rows.rows, total: Number.parseInt(count.rows[0]?.total || '0', 10) };
}
