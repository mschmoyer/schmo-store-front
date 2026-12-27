/**
 * What in a store is waiting for its merchant: orders that have not shipped, and stock that is running out.
 *
 * Read by the dashboard and by connected assistants.
 */

import { db } from '@/lib/database/connection';
import { variantName, type VariantChoice } from '@/lib/inventory/variantLabel';
import { variantOptionsSql } from '@/lib/inventory/variantRows';
import {
  AGEING_THRESHOLD_DAYS,
  NOT_IN_SHIPSTATION_SQL,
  ORDER_HAS_ACTIVE_PRODUCT_SQL,
  ORDER_HELD_SQL,
  ORDER_UNSHIPPED_STATUSES,
} from './orders';

/** Orders nobody has shipped. Values are order totals, in the store's currency. */
export interface UnshippedOrders {
  unshippedCount: number;
  unshippedValue: number;
  /** Older than {@link AGEING_THRESHOLD_DAYS}. */
  ageingCount: number;
  ageingValue: number;
  oldestUnshippedDays: number;
  /** Unshipped, but every product in them is hidden. Not in the counts above. */
  inactiveUnshippedCount: number;
  ageingThresholdDays: number;
}

/**
 * Count the orders that have not shipped.
 *
 * Only orders with an active product count. The rest are counted apart, so a paid order is never dropped
 * without a trace. Money and profit elsewhere still cover every order: hiding a product must not rewrite what
 * the store has earned.
 *
 * @param storeId - The tenant.
 * @returns The counts and what the orders are worth.
 */
export async function readUnshippedOrders(storeId: string): Promise<UnshippedOrders> {
  const { rows } = await db.query<{
    unshipped_count: string;
    unshipped_value: string;
    ageing_count: string;
    ageing_value: string;
    oldest_unshipped_days: number | null;
    inactive_unshipped_count: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE has_active)                 as unshipped_count,
       COALESCE(SUM(total_amount) FILTER (WHERE has_active), 0)
                                                          as unshipped_value,
       COUNT(*) FILTER (WHERE has_active AND created_at < CURRENT_DATE - $3::int)
                                                          as ageing_count,
       COALESCE(SUM(total_amount) FILTER (
         WHERE has_active AND created_at < CURRENT_DATE - $3::int
       ), 0)                                              as ageing_value,
       MAX(CURRENT_DATE - created_at::date) FILTER (WHERE has_active)
                                                          as oldest_unshipped_days,
       COUNT(*) FILTER (WHERE NOT has_active)             as inactive_unshipped_count
     FROM (
       SELECT o.total_amount, o.created_at, ${ORDER_HAS_ACTIVE_PRODUCT_SQL} AS has_active
         FROM orders o
        WHERE o.store_id = $1 AND o.status = ANY($2::text[])
     ) unshipped`,
    [storeId, `{${ORDER_UNSHIPPED_STATUSES.join(',')}}`, AGEING_THRESHOLD_DAYS]
  );
  const [row] = rows;
  return {
    unshippedCount: Number(row.unshipped_count),
    unshippedValue: Number(row.unshipped_value),
    ageingCount: Number(row.ageing_count),
    ageingValue: Number(row.ageing_value),
    oldestUnshippedDays: row.oldest_unshipped_days ?? 0,
    inactiveUnshippedCount: Number(row.inactive_unshipped_count),
    ageingThresholdDays: AGEING_THRESHOLD_DAYS,
  };
}

/**
 * Count orders that will not reach ShipStation by themselves. The Orders page has a tab for each.
 *
 * @param storeId - The tenant.
 * @returns How many are held, and how many are missing from ShipStation.
 */
export async function readBlockedOrders(storeId: string): Promise<{ held: number; notInShipStation: number }> {
  const { rows } = await db.query<{ held: number; missing: number }>(
    `SELECT COUNT(*) FILTER (WHERE ${ORDER_HELD_SQL})::int AS held,
            COUNT(*) FILTER (WHERE ${NOT_IN_SHIPSTATION_SQL})::int AS missing
       FROM orders o
      WHERE o.store_id = $1`,
    [storeId]
  );
  return { held: rows[0].held, notInShipStation: rows[0].missing };
}

/** A variant at or below its low-stock threshold. */
export type StockAlertRow = {
  /** The product, and its options when it has any. */
  name: string;
  sku: string | null;
  base_price: string;
  stock_quantity: number;
  low_stock_threshold: number;
  featured_image_url: string | null;
  options: VariantChoice[];
};

/**
 * Find what is low or out of stock.
 *
 * Counted per variant, against the threshold the merchant set: a size that has run out is low stock even when
 * the others have not.
 *
 * @param storeId - The tenant.
 * @returns How many are low, how many are out, and all of them, lowest first.
 */
export async function readStockAlerts(
  storeId: string
): Promise<{ low: number; out: number; items: StockAlertRow[] }> {
  const { rows } = await db.query<StockAlertRow>(
    `SELECT
       p.name,
       vs.sku,
       vs.price AS base_price,
       vs.on_hand AS stock_quantity,
       vs.low_stock_threshold,
       p.featured_image_url,
       ${variantOptionsSql('vs', 'variant_id')} AS options
     FROM variant_stock vs
     JOIN products p ON p.id = vs.product_id AND p.store_id = vs.store_id
     WHERE vs.store_id = $1
       AND vs.is_active
       AND vs.track_inventory
       AND vs.on_hand <= vs.low_stock_threshold
     ORDER BY vs.on_hand ASC`,
    [storeId]
  );
  const out = rows.filter((row) => row.stock_quantity <= 0).length;
  return {
    low: rows.length - out,
    out,
    items: rows.map((row) => ({ ...row, name: variantName(row.name, row.options) })),
  };
}
