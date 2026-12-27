/**
 * Who came to a store and what they looked for.
 *
 * Visits come from `storefront_click_events`, which every storefront page writes. The older `visitors` table
 * behind the admin's visitor tiles has had no writer since storefronts stopped calling `/api/visitors`.
 *
 * Nothing here returns an address, a visitor id or a session id, only counts of them.
 */

import { db } from '@/lib/database/connection';
import type { ReportPeriod } from './salesReports';

type ClosedPeriod = { from: Date; to: Date };

/** `occurred_at` and `created_at` carry a zone in the tables read here, so the bounds do too. */
const bounds = ({ from, to }: ReportPeriod): [string | null, string | null] => [
  from?.toISOString() ?? null,
  to?.toISOString() ?? null,
];

/** The platform console's rule for telling one visitor from another. */
const VISITOR = 'COALESCE(e.visitor_id, e.ip_hash)';

/** How busy the storefront was. */
export type VisitCounts = {
  /** Browser sessions, so somebody who comes back tomorrow counts again. */
  visits: number;
  unique_visitors: number;
  product_views: number;
};

/**
 * Count visits to a storefront.
 *
 * @param storeId - The tenant.
 * @param period - When.
 * @returns The counts. Crawlers, people who asked not to be tracked and the merchant's own visits were never
 *   recorded.
 */
export async function readVisits(storeId: string, period: ClosedPeriod): Promise<VisitCounts> {
  const { rows } = await db.query<VisitCounts>(
    `SELECT COUNT(DISTINCT COALESCE(e.session_id, ${VISITOR}))::int AS visits,
            COUNT(DISTINCT ${VISITOR})::int AS unique_visitors,
            COUNT(*) FILTER (WHERE e.event_type = 'product_view')::int AS product_views
       FROM storefront_click_events e
      WHERE e.store_id = $1 AND e.occurred_at >= $2::timestamptz AND e.occurred_at < $3::timestamptz`,
    [storeId, ...bounds(period)]
  );
  return rows[0];
}

/** One product's page views. */
export type ViewedProduct = {
  name: string;
  sku: string;
  is_active: boolean;
  views: number;
  unique_visitors: number;
};

/**
 * Rank products by how often their page was opened.
 *
 * @param storeId - The tenant. The product has to be its own too: the browser says which product was viewed.
 * @param period - When.
 * @param limit - How many.
 * @returns The most viewed first. Deleted products are left out.
 */
export async function readMostViewed(storeId: string, period: ClosedPeriod, limit: number): Promise<ViewedProduct[]> {
  const { rows } = await db.query<ViewedProduct>(
    `SELECT p.name, p.sku, p.is_active,
            COUNT(*)::int AS views,
            COUNT(DISTINCT ${VISITOR})::int AS unique_visitors
       FROM storefront_click_events e
       JOIN products p ON p.id = e.product_id AND p.store_id = e.store_id
      WHERE e.store_id = $1 AND e.event_type = 'product_view'
        AND e.occurred_at >= $2::timestamptz AND e.occurred_at < $3::timestamptz
      GROUP BY p.id
      ORDER BY views DESC, p.id
      LIMIT $4`,
    [storeId, ...bounds(period), limit]
  );
  return rows;
}

/** One search, as shoppers typed it. */
export type SearchRow = {
  search_query: string;
  search_count: string;
  avg_results: string | null;
  last_searched: Date;
};

/**
 * Rank what shoppers searched for.
 *
 * @param storeId - The tenant.
 * @param period - When.
 * @param onlyFruitless - Only searches that found nothing.
 * @returns The ten most common, spelled as they were typed.
 */
export async function readTopSearches(
  storeId: string,
  period: ReportPeriod,
  onlyFruitless: boolean
): Promise<SearchRow[]> {
  const { rows } = await db.query<SearchRow>(
    `SELECT search_query,
            COUNT(*) as search_count,
            AVG(results_count) as avg_results,
            MAX(created_at) as last_searched
       FROM search_tracking
      WHERE store_id = $1
        AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
        AND ($3::timestamptz IS NULL OR created_at < $3::timestamptz)
        AND (results_count = 0 OR NOT $4::boolean)
      GROUP BY search_query
      ORDER BY search_count DESC, last_searched DESC
      LIMIT 10`,
    [storeId, ...bounds(period), onlyFruitless]
  );
  return rows;
}

/**
 * Tell "nobody searched" from "nobody was counting".
 *
 * Storefronts do not record searches yet, so an empty list says nothing about what shoppers wanted.
 *
 * @param storeId - The tenant.
 * @returns True once a search of this store has ever been recorded.
 */
export async function hasRecordedSearches(storeId: string): Promise<boolean> {
  const { rows } = await db.query<{ recorded: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM search_tracking WHERE store_id = $1) AS recorded',
    [storeId]
  );
  return rows[0].recorded;
}

/** Counts from the old `visitors` table. Amounts are decimals from the database, as text. */
export type SameDayOrders = {
  visitors_with_orders: string;
  total_unique_visitors: string;
  avg_order_value: string | null;
};

/**
 * Count visitors who came on a day the store sold something.
 *
 * Nothing ties a visitor to an order, so this is not a conversion rate and no assistant is given it. Orders the
 * merchant entered by hand never came from a visit and are left out.
 *
 * @param storeId - The tenant.
 * @param since - From when, up to now.
 * @returns The counts, and what was spent on those days.
 */
export async function readSameDayOrders(storeId: string, since: Date): Promise<SameDayOrders> {
  const { rows } = await db.query<SameDayOrders>(
    `WITH visitor_orders AS (
       SELECT v.ip_address,
              COUNT(DISTINCT o.id) as order_count,
              SUM(o.total_amount) as total_spent
         FROM visitors v
         LEFT JOIN orders o ON v.store_id = o.store_id
          AND DATE(v.created_at) = DATE(o.created_at)
          AND o.source <> 'manual'
        WHERE v.store_id = $1 AND v.created_at >= $2::timestamp
        GROUP BY v.ip_address
     )
     SELECT COUNT(CASE WHEN order_count > 0 THEN 1 END) as visitors_with_orders,
            COUNT(*) as total_unique_visitors,
            AVG(CASE WHEN total_spent > 0 THEN total_spent END) as avg_order_value
       FROM visitor_orders`,
    [storeId, since.toISOString()]
  );
  return rows[0];
}
