/**
 * The one query behind the catalogue grid and a connected assistant's product search, so a price or a stock
 * figure is the same in both.
 */

import {
  PRODUCT_STOCK_STATUS_SQL,
  buildOrderBy,
  buildProductWhere,
  type ProductListFilters,
  type ProductSortKey,
  type StockStatus,
} from '@/lib/catalog/product-query';
import { resolveUnitPriceCents, shopperPriceSql } from '@/lib/catalog/shopperPrice';
import { db } from '@/lib/database/connection';

const PRICE_SQL = shopperPriceSql('p');

/** Every column of a product, plus what the grid works out. NUMERIC columns arrive as strings. */
export interface ProductListRow {
  [key: string]: unknown;
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  status: 'draft' | 'active' | 'archived';
  base_price: string;
  sale_price: string | null;
  override_price: string | null;
  cost_price: string | null;
  /** Units on hand across every location and variant. */
  stock_quantity: number;
  stock_status: StockStatus;
  category_name: string | null;
  days_of_cover: string | null;
  last_sale_date: Date | string | null;
}

/** Which page, and in what order. */
export interface ProductListPage {
  sort: ProductSortKey;
  direction: 'ASC' | 'DESC';
  limit: number;
  offset: number;
}

/**
 * Read one page of a store's products.
 *
 * @param storeId - The tenant.
 * @param filters - What to narrow to.
 * @param page - Which page, and in what order.
 * @returns The rows, and how many match in all.
 */
export async function listProducts(
  storeId: string,
  filters: ProductListFilters,
  page: ProductListPage
): Promise<{ rows: ProductListRow[]; total: number }> {
  const where = buildProductWhere(storeId, filters);

  /*
   * The lateral joins replace what used to be two queries per row.
   *
   * `s` is lifetime sales for the product. Cancelled orders are excluded and nothing else is —
   * a shipped order is a sale. The status predicate matches the dashboard's, because two screens
   * disagreeing about how many of a SKU sold is a bug this codebase has already shipped once.
   *
   * `w` is the last 30 and 90 days, which is what the grid's velocity column shows. Both windows
   * key off the *order's* date, never the line item's insert timestamp: for a seeded or imported
   * catalogue every line's `created_at` is the import date, which made every window return the
   * same number.
   */
  const rowsSql = `
    SELECT
      p.*,
      c.name                                                     AS category_name,
      sup.name                                                   AS supplier_name,
      COALESCE(s.total_sales, 0)::int                            AS units_sold,
      COALESCE(s.total_revenue, 0)::numeric                      AS total_revenue,
      COALESCE(s.total_orders, 0)::int                           AS total_orders,
      s.last_sale_date,
      COALESCE(w.units_30d, 0)::int                              AS units_30d,
      COALESCE(w.units_90d, 0)::int                              AS units_90d,
      p.stock_quantity * COALESCE(p.cost_price, 0)               AS inventory_value_at_cost,
      p.stock_quantity * ${PRICE_SQL}                            AS inventory_value_at_retail,
      ${PRODUCT_STOCK_STATUS_SQL}                                AS stock_status,
      /* Days of cover: at the last 90 days' rate, how long the shelf lasts. NULL when nothing
       * has sold, because "infinite cover" and "no demand signal" are different answers. */
      CASE
        WHEN COALESCE(w.units_90d, 0) > 0
        THEN ROUND(p.stock_quantity / (w.units_90d / 90.0), 1)
        ELSE NULL
      END                                                        AS days_of_cover
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id AND c.store_id = p.store_id
    LEFT JOIN suppliers sup ON sup.id = p.supplier_id AND sup.store_id = p.store_id
    LEFT JOIN LATERAL (
      SELECT
        SUM(oi.quantity)               AS total_sales,
        SUM(oi.total_price)            AS total_revenue,
        COUNT(DISTINCT oi.order_id)    AS total_orders,
        MAX(o.created_at)              AS last_sale_date
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE oi.product_id = p.id AND o.store_id = p.store_id AND o.status <> 'cancelled'
    ) s ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        SUM(CASE WHEN o.created_at >= NOW() - INTERVAL '30 days' THEN oi.quantity ELSE 0 END) AS units_30d,
        SUM(CASE WHEN o.created_at >= NOW() - INTERVAL '90 days' THEN oi.quantity ELSE 0 END) AS units_90d
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE oi.product_id = p.id AND o.store_id = p.store_id AND o.status <> 'cancelled'
        AND o.created_at >= NOW() - INTERVAL '90 days'
    ) w ON TRUE
    ${where.sql}
    ${buildOrderBy(page.sort, page.direction)}
    LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}
  `;

  const [rows, count] = await Promise.all([
    db.query<ProductListRow>(rowsSql, [...where.params, page.limit, page.offset]),
    db.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM products p ${where.sql}`, where.params),
  ]);
  return { rows: rows.rows, total: count.rows[0]?.total ?? 0 };
}

/** One combination of a product's options, as the admin counts it. */
export interface OptionStock {
  /** For example `Black / XL`. */
  title: string;
  sku: string;
  barcode: string | null;
  priceCents: number;
  /** Units on hand across every location. */
  onHand: number;
  tracked: boolean;
  /** Shoppers can choose it, once the product is on sale. */
  isActive: boolean;
}

/**
 * Read the price and stock of each option of several products.
 *
 * @param storeId - The tenant.
 * @param productIds - The products.
 * @param limit - The most to return for one product.
 * @param code - Part of a SKU or barcode. Options that have it come first, so the limit cannot hide them.
 * @returns The options by product, and how many each product has. Products without options are left out.
 */
export async function readOptionStock(
  storeId: string,
  productIds: readonly string[],
  limit: number,
  code = ''
): Promise<Map<string, { options: OptionStock[]; total: number }>> {
  const { rows } = await db.query<{
    product_id: string;
    title: string;
    sku: string;
    barcode: string | null;
    base_price: string;
    sale_price: string | null;
    override_price: string | null;
    on_hand: number;
    track_inventory: boolean;
    is_active: boolean;
    total: number;
  }>(
    `SELECT ranked.* FROM (
       SELECT v.product_id, v.title, v.sku, v.barcode, v.base_price, v.sale_price, p.override_price, vs.on_hand,
              v.track_inventory, v.is_active,
              COUNT(*) OVER (PARTITION BY v.product_id)::int AS total,
              ROW_NUMBER() OVER (
                PARTITION BY v.product_id
                ORDER BY ($4 <> '' AND strpos(lower(concat_ws(' ', v.sku, v.barcode)), lower($4)) > 0) DESC, v.position, v.id
              ) AS place
         FROM product_variants v
         JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
         JOIN variant_stock vs ON vs.variant_id = v.id AND vs.store_id = v.store_id
        WHERE v.store_id = $1 AND v.product_id = ANY($2::uuid[])
          AND EXISTS (SELECT 1 FROM product_options o
                       WHERE o.product_id = v.product_id AND o.store_id = v.store_id)
     ) ranked
     WHERE ranked.place <= $3
     ORDER BY ranked.product_id, ranked.place`,
    [storeId, productIds, limit, code]
  );

  const byProduct = new Map<string, { options: OptionStock[]; total: number }>();
  for (const row of rows) {
    const entry = byProduct.get(row.product_id) ?? { options: [], total: row.total };
    entry.options.push({
      title: row.title,
      sku: row.sku,
      barcode: row.barcode,
      priceCents: resolveUnitPriceCents(row),
      onHand: row.on_hand,
      tracked: row.track_inventory,
      isActive: row.is_active,
    });
    byProduct.set(row.product_id, entry);
  }
  return byProduct;
}
