/**
 * What a store sold, as the dashboard counts it.
 *
 * Read by the dashboard and by connected assistants, so that the two give one answer. A sale is any order
 * that was not cancelled: unpaid, partly refunded and hand-entered ones included. Refunding an order in full
 * cancels it.
 */

import { db } from '@/lib/database/connection';
import { GROSS_PROFIT_QUERY, type GrossProfitRow } from './orders';

/** A stretch of time. `from` is in it and `to` is not. Null leaves that side open. */
export interface ReportPeriod {
  from: Date | null;
  to: Date | null;
}

/** `orders.created_at` holds UTC with no zone, so the bounds are sent as UTC whatever zone the server is in. */
const bounds = ({ from, to }: ReportPeriod): [string | null, string | null] => [
  from?.toISOString() ?? null,
  to?.toISOString() ?? null,
];

const IN_PERIOD = `($2::timestamp IS NULL OR o.created_at >= $2::timestamp)
  AND ($3::timestamp IS NULL OR o.created_at < $3::timestamp)`;

/** Amounts are decimals from the database, as text. */
export interface OrderTotals {
  orders: number;
  /** What shoppers were charged: less discounts, plus shipping and tax. */
  total: string;
}

/**
 * Add up a period's order totals.
 *
 * @param storeId - The tenant.
 * @param period - Which orders, by when they were placed.
 * @returns How many, and how much.
 */
export async function readOrderTotals(storeId: string, period: ReportPeriod): Promise<OrderTotals> {
  const { rows } = await db.query<{ orders: number; total: string }>(
    `SELECT COUNT(*)::int AS orders, COALESCE(SUM(o.total_amount), 0) AS total
       FROM orders o
      WHERE o.store_id = $1 AND o.status <> 'cancelled' AND ${IN_PERIOD}`,
    [storeId, ...bounds(period)]
  );
  return rows[0];
}

/**
 * Add up what was given back on a period's orders, whenever that happened.
 *
 * Cancelled orders count here and in no other figure, because a full refund cancels the order. So this cannot
 * be taken off the others. Cancelling an order added by hand moves no money, and records none.
 *
 * @param storeId - The tenant.
 * @param period - Which orders, by when they were placed.
 * @returns How many orders had money given back, and how much.
 */
export async function readRefunds(storeId: string, period: ReportPeriod): Promise<{ orders: number; amount: string }> {
  const { rows } = await db.query<{ orders: number; amount: string }>(
    `SELECT COUNT(*)::int AS orders, COALESCE(SUM(o.refunded_amount), 0) AS amount
       FROM orders o
      WHERE o.store_id = $1 AND o.refunded_amount > 0 AND ${IN_PERIOD}`,
    [storeId, ...bounds(period)]
  );
  return rows[0];
}

/**
 * Read a period's revenue, units and gross profit. See {@link GROSS_PROFIT_QUERY}.
 *
 * @param storeId - The tenant.
 * @param period - Which orders, by when they were placed.
 * @returns The figures. A line whose cost is unknown is in `revenue` and in neither `cogs` nor `gross_profit`.
 */
export async function readGrossProfit(storeId: string, period: ReportPeriod): Promise<GrossProfitRow> {
  const { rows } = await db.query<GrossProfitRow>(GROSS_PROFIT_QUERY, [storeId, ...bounds(period)]);
  return rows[0];
}

/** One product's sales. Amounts are decimals from the database, as text. */
export type TopProductRow = {
  name: string;
  sku: string;
  is_active: boolean;
  base_price: string;
  featured_image_url: string | null;
  sales_count: string;
  revenue: string;
  /** Null when no line had a known cost. */
  gross_profit: string | null;
  /** The part of `revenue` whose cost is known. */
  costed_revenue: string;
};

/**
 * Rank products by units sold. Equal ones always come in the same order, so the limit always cuts the same ones.
 *
 * @param storeId - The tenant.
 * @param options - The period, how many, and whether to leave out products that are hidden now.
 * @returns The best first.
 */
export async function readTopProducts(
  storeId: string,
  { limit, activeOnly, ...period }: ReportPeriod & { limit: number; activeOnly: boolean }
): Promise<TopProductRow[]> {
  const { rows } = await db.query<TopProductRow>(
    `SELECT
       p.name,
       p.sku,
       p.is_active,
       p.base_price,
       p.featured_image_url,
       SUM(oi.quantity)                                    as sales_count,
       SUM(oi.quantity * oi.unit_price)                    as revenue,
       SUM(oi.quantity * (oi.unit_price - COALESCE(oi.unit_cost, p.cost_price)))
                                                           as gross_profit,
       COALESCE(SUM(oi.quantity * oi.unit_price)
         FILTER (WHERE COALESCE(oi.unit_cost, p.cost_price) IS NOT NULL), 0)
                                                           as costed_revenue
     FROM products p
     JOIN order_items oi ON oi.product_id = p.id
     JOIN orders o ON o.id = oi.order_id
     WHERE p.store_id = $1
       AND (p.is_active OR NOT $4::boolean)
       -- In the WHERE, never the ON of an outer join, where it would filter nothing and count cancelled orders.
       AND o.status <> 'cancelled'
       AND ${IN_PERIOD}
     GROUP BY p.id, p.name, p.base_price, p.featured_image_url
     HAVING SUM(oi.quantity) > 0
     ORDER BY sales_count DESC, p.id
     LIMIT $5`,
    [storeId, ...bounds(period), activeOnly, limit]
  );
  return rows;
}

/** One day or week of sales. */
export type SalesPoint = {
  /** `YYYY-MM-DD`. The first one is the day the period starts, even in the middle of a week. */
  from: string;
  orders: number;
  units: number;
  revenue: string;
};

/**
 * Split a period's sales by day or week, in UTC. Weeks start on Monday.
 *
 * @param storeId - The tenant.
 * @param period - Both ends are needed.
 * @param every - The size of a step.
 * @returns Every step in the period, empty ones included. They add up to {@link readGrossProfit}.
 */
export async function readSalesSeries(
  storeId: string,
  period: { from: Date; to: Date },
  every: 'day' | 'week'
): Promise<SalesPoint[]> {
  const { rows } = await db.query<SalesPoint>(
    `WITH sales AS (
       SELECT date_trunc($4::text, o.created_at) AS step,
              COUNT(DISTINCT o.id) AS orders,
              SUM(oi.quantity) AS units,
              SUM(oi.quantity * oi.unit_price) AS revenue
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
        WHERE o.store_id = $1 AND o.status <> 'cancelled' AND ${IN_PERIOD}
        GROUP BY 1
     )
     SELECT to_char(GREATEST(step, date_trunc('day', $2::timestamp)), 'YYYY-MM-DD') AS "from",
            COALESCE(sales.orders, 0)::int AS orders,
            COALESCE(sales.units, 0)::int AS units,
            COALESCE(sales.revenue, 0) AS revenue
       FROM generate_series(
              date_trunc($4::text, $2::timestamp),
              $3::timestamp - INTERVAL '1 millisecond',
              ('1 ' || $4::text)::interval
            ) AS step
       LEFT JOIN sales USING (step)
      ORDER BY step`,
    [storeId, ...bounds(period), every]
  );
  return rows;
}
