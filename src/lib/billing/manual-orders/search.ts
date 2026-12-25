/** Finding something to put on a manual order. */

import { resolveUnitPriceCents } from '@/lib/catalog/shopperPrice';
import { db } from '@/lib/database/connection';
import { sellableVariantStock } from '@/lib/inventory/sellable';
import { withoutControls } from './input';

/** How many results one search returns. */
const MAX_RESULTS = 20;

/** Something that can be sold, with its price and stock as checkout sees them. */
export interface SellableItem {
  readonly variantId: string;
  readonly productId: string;
  readonly name: string;
  /** "Black / XL", or null when the product has no options. */
  readonly choice: string | null;
  readonly sku: string;
  readonly unitPriceCents: number;
  /** Units left, or null when that does not limit a sale. */
  readonly available: number | null;
  readonly requiresShipping: boolean;
}

interface SellableRow extends Record<string, unknown> {
  id: string;
  product_id: string;
  name: string;
  choice: string | null;
  sku: string;
  override_price: string | null;
  sale_price: string | null;
  base_price: string;
  limited: boolean;
  available: number;
  requires_shipping: boolean;
}

/**
 * Search what a store has for sale, one result per option.
 *
 * @param storeId - The tenant.
 * @param query - Words from a name, option or SKU, in any order, or a whole barcode. Empty lists from the start.
 * @returns Up to {@link MAX_RESULTS} items, an exact SKU or barcode first.
 */
export async function findSellableItems(storeId: string, query: string): Promise<SellableItem[]> {
  const term = withoutControls(query).trim();
  const { rows } = await db.query<SellableRow>(
    `SELECT v.id, v.product_id, COALESCE(NULLIF(p.override_name, ''), p.name) AS name, c.choice, v.sku,
            p.override_price, v.sale_price, v.base_price, (v.track_inventory AND NOT v.allow_backorder) AS limited,
            ${sellableVariantStock('v')} AS available, v.requires_shipping
       FROM product_variants v
       JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
       LEFT JOIN LATERAL (
         SELECT string_agg(ov.value, ' / ' ORDER BY o.position) AS choice
           FROM variant_option_values vov
           JOIN product_options o ON o.id = vov.option_id
           JOIN product_option_values ov ON ov.id = vov.value_id
          WHERE vov.variant_id = v.id AND vov.store_id = v.store_id
       ) c ON TRUE
      WHERE v.store_id = $1 AND v.is_active AND p.is_active
        AND (v.barcode = $2 OR concat_ws(' ', p.name, p.override_name, c.choice, v.sku) ILIKE ALL ($3::text[]))
      ORDER BY (lower(v.sku) = lower($2) OR COALESCE(v.barcode, '') = $2) AND $2 <> '' DESC, name, v.position, v.id
      LIMIT ${MAX_RESULTS}`,
    [storeId, term, term.split(/\s+/).map((word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`)]
  );
  return rows.map((row) => ({
    variantId: row.id,
    productId: row.product_id,
    name: row.name,
    choice: row.choice,
    sku: row.sku,
    unitPriceCents: resolveUnitPriceCents(row),
    available: row.limited ? Math.max(row.available, 0) : null,
    requiresShipping: row.requires_shipping,
  }));
}
