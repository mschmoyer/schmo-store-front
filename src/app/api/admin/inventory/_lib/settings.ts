/**
 * Replenishment settings for one variant.
 *
 * Some settings belong to the variant (cost, reorder point, low-stock level, tracking, backorder)
 * and some to the product (order size, lead time, safety stock, supplier). A product without options
 * keeps the variant's settings on its own row, which the database copies to the single variant. A
 * product with options summarises its variants, so writing those columns on the product would be
 * overwritten and reported as saved.
 */

import type { PoolClient } from 'pg';
import { AdminApiError } from '@/lib/api/adminError';
import type { StockVariant } from '@/lib/inventory/variantRows';

const INTEGER_SETTINGS = [
  'low_stock_threshold',
  'reorder_point',
  'reorder_quantity',
  'lead_time_days',
  'safety_stock'
] as const;

/** The settings `product_variants` holds. Everything else is product-level. */
export const VARIANT_SETTINGS: readonly string[] = [
  'cost_price',
  'reorder_point',
  'low_stock_threshold',
  'track_inventory',
  'allow_backorder'
];

/** Validated column values, keyed by column name. */
export type InventorySettings = Record<string, number | string | boolean | null>;

/**
 * Validate the settings in a request body.
 *
 * @param body - The request body. Anything absent is left alone.
 * @returns The values to write, keyed by column.
 * @throws AdminApiError when a value is out of range.
 */
export function parseSettings(body: Record<string, unknown>): InventorySettings {
  const settings: InventorySettings = {};

  for (const field of INTEGER_SETTINGS) {
    if (body[field] === undefined) continue;
    if (body[field] === null) {
      settings[field] = null;
      continue;
    }
    const parsed = Math.trunc(Number(body[field]));
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new AdminApiError(`${field.replace(/_/g, ' ')} must be 0 or more`, 400);
    }
    settings[field] = parsed;
  }

  /* Null means "not known" rather than zero. The valuation reports depend on telling those apart. */
  if (body.unit_cost !== undefined || body.cost_price !== undefined) {
    const raw = body.unit_cost ?? body.cost_price;
    if (raw === null || raw === '') {
      settings.cost_price = null;
    } else {
      const cost = Number(raw);
      if (!Number.isFinite(cost) || cost < 0) {
        throw new AdminApiError('Unit cost must be 0 or more', 400);
      }
      settings.cost_price = cost;
    }
  }

  if (body.supplier_id !== undefined) {
    settings.supplier_id =
      body.supplier_id === null || body.supplier_id === '' ? null : String(body.supplier_id);
  }
  if (body.track_inventory !== undefined) settings.track_inventory = Boolean(body.track_inventory);
  if (body.allow_backorder !== undefined) settings.allow_backorder = Boolean(body.allow_backorder);

  return settings;
}

/**
 * Write settings for one variant, inside the caller's transaction.
 *
 * Column names come only from {@link parseSettings}, never from the request.
 *
 * @param tx - An open transaction.
 * @param storeId - The tenant.
 * @param variant - A variant already proven to belong to the store.
 * @param settings - The parsed values.
 * @throws AdminApiError when nothing would be written, or the row is gone.
 */
export async function applySettings(
  tx: PoolClient,
  storeId: string,
  variant: StockVariant,
  settings: InventorySettings
): Promise<void> {
  const entries = Object.entries(settings);
  if (entries.length === 0) throw new AdminApiError('Nothing to update', 400);

  if (settings.supplier_id) {
    const supplier = await tx.query('SELECT id FROM suppliers WHERE id = $1 AND store_id = $2', [
      settings.supplier_id,
      storeId
    ]);
    if (supplier.rows.length === 0) {
      throw new AdminApiError('That supplier is not in this store', 400);
    }
  }

  const onVariant = variant.has_options
    ? entries.filter(([column]) => VARIANT_SETTINGS.includes(column))
    : [];
  const onProduct = entries.filter(
    ([column]) => !variant.has_options || !VARIANT_SETTINGS.includes(column)
  );

  const write = async (table: 'products' | 'product_variants', id: string, list: typeof entries) => {
    if (list.length === 0) return;
    const assignments = list.map(([column], at) => `${column} = $${at + 3}`).join(', ');
    const result = await tx.query(
      `UPDATE ${table} SET ${assignments}, updated_at = NOW() WHERE id = $1 AND store_id = $2`,
      [id, storeId, ...list.map(([, value]) => value)]
    );
    if (result.rowCount !== 1) throw new AdminApiError('That product is not in this store', 404);
  };

  /* Product first, the order every stock writer locks in. */
  await tx.query('SELECT 1 FROM products WHERE id = $1 AND store_id = $2 FOR UPDATE', [
    variant.product_id,
    storeId
  ]);
  await write('product_variants', variant.variant_id, onVariant);
  await write('products', variant.product_id, onProduct);
}
