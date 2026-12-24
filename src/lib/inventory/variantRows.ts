/**
 * The SQL and lookups every per-variant inventory screen shares.
 *
 * Stock belongs to the variant, but orders written before migration 047 and purchase lines for a
 * SKU typed by hand carry no variant. The rules for which variant such a row counts towards live
 * here once, so the grid, the reports and the reorder screen cannot answer differently.
 */

import type { PoolClient } from 'pg';
import { db } from '@/lib/database/connection';
import { AdminApiError } from '@/lib/api/adminError';
import { variantName, type VariantChoice } from './variantLabel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A variant's choices as a JSON array, in option order. `[]` for a product without options.
 *
 * @param v - Alias of a row with `store_id` and `id` or `variant_id`.
 * @param idColumn - Which column holds the variant id.
 * @returns A SQL expression containing no user input.
 */
export function variantOptionsSql(v = 'v', idColumn: 'id' | 'variant_id' = 'id'): string {
  return `COALESCE((
    SELECT json_agg(json_build_object('name', o.name, 'value', ov.value) ORDER BY o.position)
      FROM variant_option_values vov
      JOIN product_options o ON o.id = vov.option_id AND o.store_id = vov.store_id
      JOIN product_option_values ov ON ov.id = vov.value_id AND ov.store_id = vov.store_id
     WHERE vov.variant_id = ${v}.${idColumn} AND vov.store_id = ${v}.store_id
  ), '[]'::json)`;
}

/**
 * Whether the product has options, as opposed to the single implicit variant.
 *
 * @param p - Alias of a row carrying `store_id` and the product id.
 * @param idColumn - Which column holds the product id.
 * @returns A boolean SQL expression.
 */
export function hasOptionsSql(p = 'p', idColumn: 'id' | 'product_id' = 'id'): string {
  return `EXISTS (SELECT 1 FROM product_options po_has
                   WHERE po_has.product_id = ${p}.${idColumn} AND po_has.store_id = ${p}.store_id)`;
}

/**
 * Whether an order line counts towards a variant.
 *
 * A line that names a variant counts towards it. A line from before variants counts towards the
 * product's only variant, or, once there are several, the one whose SKU it recorded.
 *
 * @param oi - Alias of `order_items`.
 * @param v - Alias of `product_variants`, or of `variant_stock` with `idColumn` set to match.
 * @param idColumn - Which column of `v` holds the variant id.
 * @returns A boolean SQL expression.
 */
export function salesLineMatch(oi = 'oi', v = 'v', idColumn: 'id' | 'variant_id' = 'id'): string {
  return `${oi}.product_id = ${v}.product_id AND (
    ${oi}.variant_id = ${v}.${idColumn}
    OR (${oi}.variant_id IS NULL AND (
      lower(${oi}.product_sku) = lower(${v}.sku)
      OR NOT EXISTS (SELECT 1 FROM product_variants sib
                      WHERE sib.product_id = ${v}.product_id AND sib.store_id = ${v}.store_id AND sib.id <> ${v}.${idColumn})
    ))
  )`;
}

/**
 * Whether a purchase order line counts towards a variant: by the variant it names, else by SKU.
 *
 * @param poi - Alias of `purchase_order_items`.
 * @param v - Alias of `product_variants`, or of `variant_stock`.
 * @param idColumn - Which column of `v` holds the variant id.
 * @returns A boolean SQL expression. The caller must still scope the purchase order by store.
 */
export function purchaseLineMatch(poi = 'poi', v = 'v', idColumn: 'id' | 'variant_id' = 'id'): string {
  return `(${poi}.variant_id = ${v}.${idColumn}
    OR (${poi}.variant_id IS NULL AND lower(${poi}.product_sku) = lower(${v}.sku)))`;
}

/** A variant resolved for a stock action, proven to belong to the store and product. */
export interface StockVariant {
  [column: string]: unknown;
  variant_id: string;
  product_id: string;
  product_name: string;
  /** The variant's SKU, falling back to the product's. */
  sku: string;
  title: string;
  has_options: boolean;
  options: VariantChoice[];
  /** The name with the choices after it, for messages and documents. */
  display_name: string;
}

/**
 * Find the variant a request is about.
 *
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param variantId - The variant named, or nothing when the product has only one.
 * @param client - An open transaction, when there is one.
 * @returns The variant.
 * @throws AdminApiError 404 when it is not this store's product or not that product's variant, 409
 *   when none was named and there are several.
 */
export async function findStockVariant(
  storeId: string,
  productId: string,
  variantId?: unknown,
  client?: PoolClient
): Promise<StockVariant> {
  const named = variantId === undefined || variantId === null || variantId === '' ? null : variantId;
  if (!UUID.test(productId)) throw new AdminApiError('That product is not in this store', 404);
  if (named !== null && (typeof named !== 'string' || !UUID.test(named))) {
    throw new AdminApiError('That variant is not part of this product', 404);
  }

  const sql = `SELECT v.id AS variant_id, v.product_id, p.name AS product_name,
       COALESCE(NULLIF(v.sku, ''), p.sku) AS sku, v.title,
       ${hasOptionsSql('p')} AS has_options,
       ${variantOptionsSql('v')} AS options
  FROM product_variants v
  JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
 WHERE v.store_id = $1 AND v.product_id = $2 AND ($3::uuid IS NULL OR v.id = $3::uuid)
 ORDER BY v.position, v.id
 LIMIT 2`;
  const values = [storeId, productId, named];
  const found = client
    ? await client.query<StockVariant>(sql, values)
    : await db.query<StockVariant>(sql, values);

  if (found.rows.length === 0) {
    throw new AdminApiError(
      named ? 'That variant is not part of this product' : 'That product is not in this store',
      404
    );
  }
  if (found.rows.length > 1) {
    throw new AdminApiError(
      'This product has several variants. Choose which one the stock change is for.',
      409
    );
  }

  const row = found.rows[0];
  return { ...row, display_name: variantName(row.product_name, row.options) };
}
