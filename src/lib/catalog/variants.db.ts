/**
 * Reading and saving a product's options and variants.
 *
 * Every query carries `store_id`. A variant's id travels through a shopper's cart, so a lookup on the
 * id alone would let one shop sell another's stock.
 *
 * A save keeps ids. Renaming XL to X-Large, or moving Colour above Size, must leave the same variant
 * with the same stock, links and sales history, so nothing here deletes and rebuilds. Every write is
 * one statement for the whole product, because 2,048 round trips is a timeout.
 */

import { randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';

import { AdminApiError } from '@/lib/api/adminError';
import { centsToDecimalString, toCents } from '@/lib/billing/money';
import { db } from '@/lib/database/connection';
import { sellableVariantStock } from '@/lib/inventory/sellable';
import { mediaUrl } from '@/lib/media/store';

import type { SaveVariantsBody } from './variant-schema';
import { variantTitle } from './variants';
import type { OptionValue, ProductOption, StorefrontVariant } from './variants';

type Queryable = Pick<typeof db, 'query'>;

/** A variant as the admin edits it. */
export interface AdminVariant {
  id: string;
  options: string[];
  title: string;
  sku: string;
  barcode: string | null;
  priceCents: number;
  salePriceCents: number | null;
  costCents: number | null;
  weight: number | null;
  weightUnit: string;
  requiresShipping: boolean;
  trackInventory: boolean;
  allowBackorder: boolean;
  imageMediaId: string | null;
  imageUrl: string | null;
  isActive: boolean;
  /** The variant's own supplier page; null when it uses the product's. */
  sourcingUrl: string | null;
  /** Units in the building, all locations. */
  onHand: number;
  /** Units a shopper could buy now. */
  available: number;
}

/** Everything the variant editor needs. */
export interface ProductVariants {
  /** Changes whenever anything editable here changes. Stock is left out: a sale is not an edit. */
  version: string;
  options: (ProductOption & { id: string })[];
  variants: AdminVariant[];
}

/** A variant that a save would delete. */
export interface RemovedVariant {
  id: string;
  title: string;
  sku: string;
  onHand: number;
}

/** A save that needs the merchant to look at something first. Nothing was written. */
export class VariantSaveConflict extends Error {
  /**
   * @param code - What kind of conflict.
   * @param message - What to tell the merchant.
   * @param removed - The variants that would go, for `CONFIRM_REMOVAL`.
   */
  constructor(
    readonly code: 'STALE' | 'CONFIRM_REMOVAL' | 'IN_CHECKOUT' | 'SKU_TAKEN',
    message: string,
    readonly removed: RemovedVariant[] = []
  ) {
    super(message);
    this.name = 'VariantSaveConflict';
  }
}

interface OptionRow extends Record<string, unknown> {
  id: string;
  name: string;
  values: { id: string; value: string; swatch: string | null }[];
}

interface VariantRow extends Record<string, unknown> {
  id: string;
  options: string[];
  title: string;
  sku: string;
  barcode: string | null;
  base_price: string;
  sale_price: string | null;
  override_price: string | null;
  cost_price: string | null;
  weight: string | null;
  weight_unit: string | null;
  requires_shipping: boolean;
  track_inventory: boolean;
  allow_backorder: boolean;
  image_media_id: string | null;
  is_active: boolean;
  sourcing_url: string | null;
  on_hand: number;
  available: number;
}

const OPTIONS_SQL = `
  SELECT o.id, o.name,
         COALESCE((SELECT json_agg(json_build_object('id', v.id, 'value', v.value, 'swatch', v.swatch)
                                   ORDER BY v.position, v.value)
                     FROM product_option_values v
                    WHERE v.option_id = o.id AND v.store_id = o.store_id), '[]'::json) AS values
    FROM product_options o
   WHERE o.store_id = $1 AND o.product_id = $2
   ORDER BY o.position`;

const CHOICES_SQL = `
  LEFT JOIN LATERAL (
    SELECT array_agg(ov.value::text ORDER BY o.position) AS options
      FROM variant_option_values vov
      JOIN product_options o ON o.id = vov.option_id
      JOIN product_option_values ov ON ov.id = vov.value_id
     WHERE vov.variant_id = v.id AND vov.store_id = v.store_id
  ) c ON TRUE`;

/** Hashes what the editor can change, so a save can tell whether someone else changed it first. */
const VERSION_SQL = `
  SELECT md5(
    COALESCE((SELECT string_agg(concat_ws('~', o.id, o.position, o.name, x.vals), '|' ORDER BY o.id)
       FROM product_options o
       LEFT JOIN LATERAL (
         SELECT string_agg(concat_ws(':', v.id, v.position, v.value, v.swatch), ',' ORDER BY v.id) AS vals
           FROM product_option_values v WHERE v.option_id = o.id
       ) x ON TRUE
      WHERE o.store_id = $1 AND o.product_id = $2), '')
    || '#' ||
    COALESCE((SELECT string_agg(md5(row(v.id, v.position, v.option_key, v.sku, v.barcode, v.base_price,
        v.sale_price, v.cost_price, v.weight, v.weight_unit, v.requires_shipping, v.track_inventory,
        v.allow_backorder, v.image_media_id, v.is_active, v.sourcing_url)::text), '' ORDER BY v.id)
       FROM product_variants v WHERE v.store_id = $1 AND v.product_id = $2), '')
  ) AS version`;

/**
 * Read a product's options and variants for the admin.
 *
 * A product with no options comes back with its one variant and an empty option list, carrying the
 * price a shopper pays today, so that adding options starts from there.
 *
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param on - The pool, or an open transaction.
 * @returns The variants, or null when the product is not this store's.
 */
export async function readProductVariants(
  storeId: string,
  productId: string,
  on: Queryable = db
): Promise<ProductVariants | null> {
  const version = await on.query<{ version: string }>(VERSION_SQL, [storeId, productId]);
  const options = await on.query<OptionRow>(OPTIONS_SQL, [storeId, productId]);
  const variants = await on.query<VariantRow>(
    `SELECT v.id, COALESCE(c.options, '{}') AS options, v.title, v.sku, v.barcode, v.base_price,
            v.sale_price, p.override_price, v.cost_price, v.weight, v.weight_unit,
            v.requires_shipping, v.track_inventory, v.allow_backorder, v.image_media_id, v.is_active,
            v.sourcing_url,
            COALESCE((SELECT SUM(l.on_hand) FROM inventory_levels l
                       WHERE l.variant_id = v.id AND l.store_id = v.store_id), 0)::int AS on_hand,
            ${sellableVariantStock('v')} AS available
       FROM product_variants v
       JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
       ${CHOICES_SQL}
      WHERE v.store_id = $1 AND v.product_id = $2
      ORDER BY v.position, v.id`,
    [storeId, productId]
  );
  if (variants.rows.length === 0) return null;

  return {
    version: version.rows[0].version,
    options: options.rows,
    variants: variants.rows.map((row) => {
      const base = toCents(row.base_price);
      const override = row.override_price === null ? 0 : toCents(row.override_price);
      return {
        id: row.id,
        options: row.options,
        title: row.title,
        sku: row.sku,
        barcode: row.barcode,
        // An override is a product-level price that beats the others. With options there is no
        // product-level price, so it becomes the price, or the sale price when it is lower.
        priceCents: override > base ? override : base,
        salePriceCents:
          override > 0
            ? override < base
              ? override
              : null
            : row.sale_price === null
              ? null
              : toCents(row.sale_price),
        costCents: row.cost_price === null ? null : toCents(row.cost_price),
        weight: row.weight === null ? null : Number(row.weight),
        weightUnit: row.weight_unit ?? 'lb',
        requiresShipping: row.requires_shipping,
        trackInventory: row.track_inventory,
        allowBackorder: row.allow_backorder,
        imageMediaId: row.image_media_id,
        imageUrl: row.image_media_id ? mediaUrl(row.image_media_id) : null,
        isActive: row.is_active,
        sourcingUrl: row.sourcing_url,
        onHand: row.on_hand,
        available: row.available,
      };
    }),
  };
}

/**
 * Read what a shopper can choose from. Hidden variants are left out entirely.
 *
 * @param storeId - The tenant.
 * @param productId - The product.
 * @returns The options and variants, or null when the product has no options.
 */
export async function readStorefrontVariants(
  storeId: string,
  productId: string
): Promise<{ options: ProductOption[]; variants: StorefrontVariant[] } | null> {
  const options = await db.query<OptionRow>(OPTIONS_SQL, [storeId, productId]);
  if (options.rows.length === 0) return null;

  const { rows } = await db.query<VariantRow>(
    `SELECT v.id, c.options, v.sku, v.base_price, v.sale_price, v.track_inventory,
            v.allow_backorder, v.image_media_id, ${sellableVariantStock('v')} AS available
       FROM product_variants v ${CHOICES_SQL}
      WHERE v.store_id = $1 AND v.product_id = $2 AND v.is_active AND c.options IS NOT NULL
      ORDER BY v.position, v.id`,
    [storeId, productId]
  );

  const variants = rows.map((row): StorefrontVariant => {
    const base = toCents(row.base_price);
    const sale = row.sale_price === null ? 0 : toCents(row.sale_price);
    const onSale = sale > 0 && sale < base;
    const limited = row.track_inventory && !row.allow_backorder;
    return {
      id: row.id,
      sku: row.sku,
      options: row.options,
      priceCents: onSale ? sale : base,
      compareAtCents: onSale ? base : null,
      available: !limited || row.available > 0,
      stock: limited ? Math.max(row.available, 0) : null,
      backorder: row.track_inventory && row.allow_backorder && row.available <= 0,
      imageUrl: row.image_media_id ? mediaUrl(row.image_media_id) : null,
    };
  });

  // A value no visible variant uses would be a button that can never work.
  const used = options.rows.map((_, at) => new Set(variants.map((variant) => variant.options[at])));
  return {
    options: options.rows.map((option, at) => ({
      id: option.id,
      name: option.name,
      values: option.values.filter((entry) => used[at].has(entry.value)),
    })),
    variants,
  };
}

/**
 * Save a product's options and variants, all of it or none.
 *
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param body - A validated save.
 * @param actorUserId - Who is saving, for the stock history.
 * @param on - A caller's open transaction to join, which then commits or rolls back with it.
 * @returns What is now stored.
 * @throws {VariantSaveConflict} When someone else saved first, variants would be removed without the
 *   merchant having seen which, one of those is being bought right now, or a SKU is taken.
 */
export async function saveProductVariants(
  storeId: string,
  productId: string,
  body: SaveVariantsBody,
  actorUserId: string | null,
  on?: PoolClient
): Promise<ProductVariants> {
  const run = async (tx: PoolClient): Promise<ProductVariants> => {
    const product = await tx.query(
      'SELECT 1 FROM products WHERE id = $1 AND store_id = $2 FOR UPDATE',
      [productId, storeId]
    );
    if (product.rows.length === 0) throw new AdminApiError('Product not found', 404);

    const before = await readProductVariants(storeId, productId, tx);
    if (!before) throw new AdminApiError('Product not found', 404);
    if (before.version !== body.version) {
      throw new VariantSaveConflict(
        'STALE',
        'These variants were changed somewhere else since you opened them. Reload to see the latest, then make your changes again.'
      );
    }

    const known = new Map(before.variants.map((variant) => [variant.id, variant]));
    if (body.variants.some((variant) => variant.id && !known.has(variant.id))) {
      throw new AdminApiError('One of these variants does not belong to this product', 400);
    }

    await refuseTakenSkus(tx, storeId, productId, body);
    await removeVariants(tx, storeId, productId, before, body, actorUserId);

    // Two variants may trade SKUs, and two options may trade places, in one save.
    await tx.query(
      'SET CONSTRAINTS product_variants_store_sku_key, product_options_position_unique DEFERRED'
    );

    // Going back to one variant: it has to be written while the options still exist, so that the
    // product row takes its price and SKU before it stops being a summary.
    const options = body.options.length > 0 ? await saveOptions(tx, storeId, productId, body, before) : [];
    const ids = await saveVariantRows(tx, storeId, productId, body, known);
    if (options.length > 0) {
      await saveChoices(tx, storeId, productId, body, options, ids);
    } else {
      await tx.query('DELETE FROM product_options WHERE store_id = $1 AND product_id = $2', [
        storeId,
        productId,
      ]);
      // From here the product row is copied over its only variant on every write. These three were
      // never part of the summary, so the product has to be given the variant's first.
      await tx.query(
        `UPDATE products p
            SET low_stock_threshold = v.low_stock_threshold, reorder_point = v.reorder_point,
                shipstation_product_id = v.shipstation_product_id,
                sourcing_url = COALESCE(v.sourcing_url, p.sourcing_url), updated_at = NOW()
           FROM product_variants v
          WHERE p.id = $2 AND p.store_id = $1 AND v.product_id = p.id AND v.store_id = p.store_id`,
        [storeId, productId]
      );
      // The variant grid is about to disappear. A link left on the variant would keep beating the
      // product's, with nowhere to see or change it.
      await tx.query(
        `UPDATE product_variants SET sourcing_url = NULL
          WHERE store_id = $1 AND product_id = $2 AND sourcing_url IS NOT NULL`,
        [storeId, productId]
      );
    }

    await tx.query('SET CONSTRAINTS ALL IMMEDIATE');
    await applyStockChanges(tx, storeId, productId, body, ids, actorUserId);

    const after = await readProductVariants(storeId, productId, tx);
    if (!after) throw new AdminApiError('Product not found', 404);
    return after;
  };
  return on ? run(on) : db.transaction(run);
}

/**
 * Refuse SKUs that another product in the store already uses.
 *
 * @param tx - The transaction.
 * @param storeId - The tenant.
 * @param productId - The product being saved, whose own SKUs are free to move between its variants.
 * @param body - The save.
 * @returns Nothing.
 */
async function refuseTakenSkus(
  tx: PoolClient,
  storeId: string,
  productId: string,
  body: SaveVariantsBody
): Promise<void> {
  const taken = await tx.query<{ sku: string; name: string }>(
    `SELECT v.sku, p.name FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE v.store_id = $1 AND v.product_id <> $2 AND lower(v.sku) = ANY($3::text[])
      ORDER BY v.sku LIMIT 5`,
    [storeId, productId, body.variants.map((variant) => variant.sku.toLowerCase())]
  );
  if (taken.rows.length > 0) {
    throw new VariantSaveConflict(
      'SKU_TAKEN',
      `Already used by another product: ${taken.rows.map((row) => `${row.sku} (${row.name})`).join(', ')}.`
    );
  }
}

/**
 * Delete the variants a save leaves out, once the merchant has agreed to which.
 *
 * Units still counted against one are written off through the ledger first, so the stock history says
 * where they went.
 *
 * @param tx - The transaction.
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param before - What was stored.
 * @param body - The save.
 * @param actorUserId - Who is saving.
 * @returns Nothing.
 */
async function removeVariants(
  tx: PoolClient,
  storeId: string,
  productId: string,
  before: ProductVariants,
  body: SaveVariantsBody,
  actorUserId: string | null
): Promise<void> {
  const kept = new Set(body.variants.flatMap((variant) => (variant.id ? [variant.id] : [])));
  const removed = before.variants.filter((variant) => !kept.has(variant.id));
  if (removed.length === 0) return;

  if (!body.confirmRemoval) {
    throw new VariantSaveConflict(
      'CONFIRM_REMOVAL',
      `This removes ${removed.length} variant${removed.length === 1 ? '' : 's'}.`,
      removed.map(({ id, title, sku, onHand }) => ({ id, title, sku, onHand }))
    );
  }

  const ids = removed.map((variant) => variant.id);
  const buying = await tx.query<{ title: string }>(
    `SELECT DISTINCT v.title FROM checkout_reservations r JOIN product_variants v ON v.id = r.variant_id
      WHERE r.store_id = $1 AND r.variant_id = ANY($2::uuid[])
        AND r.released_at IS NULL AND r.expires_at > NOW() LIMIT 5`,
    [storeId, ids]
  );
  if (buying.rows.length > 0) {
    throw new VariantSaveConflict(
      'IN_CHECKOUT',
      `A shopper is paying for ${buying.rows.map((row) => row.title).join(', ')} right now. ` +
        'Hide it instead, and remove it once the checkout has finished or expired (up to 70 minutes).'
    );
  }

  await tx.query(
    `SELECT post_inventory_movement(l.store_id, l.product_id, -l.on_hand, 'write_off'::inventory_reason,
              l.location_id, 'variant_removed', NULL, $4, 'Variant removed', NULL, l.variant_id)
       FROM inventory_levels l
      WHERE l.store_id = $1 AND l.product_id = $2 AND l.variant_id = ANY($3::uuid[]) AND l.on_hand <> 0`,
    [storeId, productId, ids, actorUserId]
  );
  // The last variant is replaced in this same transaction; the check for one waits until commit.
  await tx.query(
    'DELETE FROM product_variants WHERE store_id = $1 AND product_id = $2 AND id = ANY($3::uuid[])',
    [storeId, productId, ids]
  );
}

/** An option after saving, every id known. */
interface SavedOption {
  id: string;
  values: { id: string; value: string }[];
}

/**
 * Write the options and their values, keeping the ids of those that were only renamed or moved.
 *
 * @param tx - The transaction.
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param body - The save.
 * @param before - What was stored.
 * @returns The options in order, with ids.
 */
async function saveOptions(
  tx: PoolClient,
  storeId: string,
  productId: string,
  body: SaveVariantsBody,
  before: ProductVariants
): Promise<SavedOption[]> {
  const stored = new Map(before.options.map((option) => [option.id, option]));
  const options = body.options.map((option, at) => {
    const existing = option.id ? stored.get(option.id) : undefined;
    if (option.id && !existing) {
      throw new AdminApiError('One of these options does not belong to this product', 400);
    }
    const storedValues = new Set(existing?.values.map((entry) => entry.id) ?? []);
    return {
      id: existing?.id ?? randomUUID(),
      name: option.name,
      position: at + 1,
      values: option.values.map((entry: OptionValue, index) => {
        if (entry.id && !storedValues.has(entry.id)) {
          throw new AdminApiError('One of these values does not belong to this option', 400);
        }
        return {
          id: entry.id ?? randomUUID(),
          value: entry.value,
          swatch: entry.swatch,
          position: index + 1,
        };
      }),
    };
  });

  const values = options.flatMap((option) =>
    option.values.map((entry) => ({ ...entry, option_id: option.id }))
  );
  const optionIds = options.map((option) => option.id);
  const valueIds = values.map((entry) => entry.id);

  await tx.query(
    `DELETE FROM product_options WHERE store_id = $1 AND product_id = $2 AND NOT (id = ANY($3::uuid[]))`,
    [storeId, productId, optionIds]
  );
  await tx.query(
    `DELETE FROM product_option_values
      WHERE store_id = $1 AND option_id = ANY($2::uuid[]) AND NOT (id = ANY($3::uuid[]))`,
    [storeId, optionIds, valueIds]
  );

  // Names are unique ignoring case, by an index that cannot wait. Renames step through a name that
  // nothing else can have, so "Small" and "Large" may trade places.
  await tx.query(
    `UPDATE product_options o SET name = o.id::text
       FROM jsonb_to_recordset($2::jsonb) AS n (id uuid, name text)
      WHERE o.id = n.id AND o.store_id = $1 AND o.name <> n.name`,
    [storeId, JSON.stringify(options)]
  );
  await tx.query(
    `UPDATE product_option_values v SET value = v.id::text
       FROM jsonb_to_recordset($2::jsonb) AS n (id uuid, value text)
      WHERE v.id = n.id AND v.store_id = $1 AND v.value <> n.value`,
    [storeId, JSON.stringify(values)]
  );

  await tx.query(
    `INSERT INTO product_options (id, store_id, product_id, name, position)
     SELECT n.id, $1, $2, n.name, n.position
       FROM jsonb_to_recordset($3::jsonb) AS n (id uuid, name text, position int)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, position = EXCLUDED.position, updated_at = NOW()`,
    [storeId, productId, JSON.stringify(options)]
  );
  await tx.query(
    `INSERT INTO product_option_values (id, store_id, option_id, value, position, swatch)
     SELECT n.id, $1, n.option_id, n.value, n.position, n.swatch
       FROM jsonb_to_recordset($2::jsonb)
            AS n (id uuid, option_id uuid, value text, position int, swatch text)
     ON CONFLICT (id) DO UPDATE
       SET value = EXCLUDED.value, position = EXCLUDED.position, swatch = EXCLUDED.swatch`,
    [storeId, JSON.stringify(values)]
  );
  return options;
}

/**
 * Write the variant rows.
 *
 * @param tx - The transaction.
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param body - The save.
 * @param known - The variants already stored, by id.
 * @returns The id of each variant, in the order they were sent.
 */
async function saveVariantRows(
  tx: PoolClient,
  storeId: string,
  productId: string,
  body: SaveVariantsBody,
  known: ReadonlyMap<string, AdminVariant>
): Promise<string[]> {
  const rows = body.variants.map((variant, at) => ({
    id: variant.id ?? randomUUID(),
    title: variant.options.length > 0 ? variantTitle(variant.options) : 'Default Title',
    position: at + 1,
    sku: variant.sku,
    barcode: variant.barcode || null,
    base_price: centsToDecimalString(variant.priceCents),
    sale_price: variant.salePriceCents === null ? null : centsToDecimalString(variant.salePriceCents),
    cost_price: variant.costCents === null ? null : centsToDecimalString(variant.costCents),
    weight: variant.weight,
    weight_unit: variant.weightUnit,
    requires_shipping: variant.requiresShipping,
    track_inventory: variant.trackInventory,
    allow_backorder: variant.allowBackorder,
    image_media_id: variant.imageMediaId,
    is_active: variant.isActive,
    // Left out by a CSV import and by an editor opened before links existed: neither means "clear it".
    sourcing_url:
      variant.sourcingUrl === undefined
        ? ((variant.id && known.get(variant.id)?.sourcingUrl) || null)
        : variant.sourcingUrl,
    // A placeholder for a new row, unique until the trigger on its choices writes the real one.
    option_key: `new:${at}`,
  }));

  const columns = `title, position, sku, barcode, base_price, sale_price, cost_price, weight, weight_unit,
    requires_shipping, track_inventory, allow_backorder, image_media_id, is_active, sourcing_url`;
  await tx.query(
    `INSERT INTO product_variants (id, store_id, product_id, option_key, ${columns})
     SELECT id, $1, $2, option_key, ${columns}
       FROM jsonb_to_recordset($3::jsonb) AS n (
         id uuid, option_key text, title text, position int, sku text, barcode text,
         base_price numeric, sale_price numeric, cost_price numeric, weight numeric, weight_unit text,
         requires_shipping boolean, track_inventory boolean, allow_backorder boolean,
         image_media_id uuid, is_active boolean, sourcing_url text)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title, position = EXCLUDED.position, sku = EXCLUDED.sku,
       barcode = EXCLUDED.barcode, base_price = EXCLUDED.base_price, sale_price = EXCLUDED.sale_price,
       cost_price = EXCLUDED.cost_price, weight = EXCLUDED.weight, weight_unit = EXCLUDED.weight_unit,
       requires_shipping = EXCLUDED.requires_shipping, track_inventory = EXCLUDED.track_inventory,
       allow_backorder = EXCLUDED.allow_backorder, image_media_id = EXCLUDED.image_media_id,
       is_active = EXCLUDED.is_active, sourcing_url = EXCLUDED.sourcing_url, updated_at = NOW()`,
    [storeId, productId, JSON.stringify(rows)]
  );
  return rows.map((row) => row.id);
}

/**
 * Write which value of each option every variant is.
 *
 * @param tx - The transaction.
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param body - The save.
 * @param options - The saved options, in order.
 * @param ids - The variants' ids, in the order they were sent.
 * @returns Nothing.
 */
async function saveChoices(
  tx: PoolClient,
  storeId: string,
  productId: string,
  body: SaveVariantsBody,
  options: SavedOption[],
  ids: string[]
): Promise<void> {
  const valueIds = options.map(
    (option) => new Map(option.values.map((entry) => [entry.value.toLowerCase(), entry.id]))
  );
  const choices = body.variants.flatMap((variant, at) =>
    variant.options.map((value, index) => ({
      variant_id: ids[at],
      option_id: options[index].id,
      value_id: valueIds[index].get(value.toLowerCase()),
    }))
  );
  await tx.query(
    `INSERT INTO variant_option_values (variant_id, store_id, option_id, value_id)
     SELECT n.variant_id, $1, n.option_id, n.value_id
       FROM jsonb_to_recordset($2::jsonb) AS n (variant_id uuid, option_id uuid, value_id uuid)
     ON CONFLICT (variant_id, option_id) DO UPDATE SET value_id = EXCLUDED.value_id
       WHERE variant_option_values.value_id <> EXCLUDED.value_id`,
    [storeId, JSON.stringify(choices)]
  );

  const incomplete = await tx.query(
    `SELECT 1 FROM product_variants v
      WHERE v.store_id = $1 AND v.product_id = $2
        AND (SELECT COUNT(*) FROM variant_option_values c WHERE c.variant_id = v.id) <> $3 LIMIT 1`,
    [storeId, productId, options.length]
  );
  if (incomplete.rows.length > 0) {
    throw new AdminApiError('Every variant needs a value for every option', 400);
  }
}

/**
 * Apply the stock the merchant typed, as movements at the default location.
 *
 * @param tx - The transaction.
 * @param storeId - The tenant.
 * @param productId - The product.
 * @param body - The save.
 * @param ids - The variants' ids, in the order they were sent.
 * @param actorUserId - Who is saving.
 * @returns Nothing.
 */
async function applyStockChanges(
  tx: PoolClient,
  storeId: string,
  productId: string,
  body: SaveVariantsBody,
  ids: string[],
  actorUserId: string | null
): Promise<void> {
  const changes = body.variants.flatMap((variant, at) => {
    const delta = variant.stock ? variant.stock.to - variant.stock.from : 0;
    return delta === 0
      ? []
      : [{ variant_id: ids[at], delta, reason: variant.id ? 'correction' : 'initial_stock' }];
  });
  if (changes.length === 0) return;
  await tx.query(
    `SELECT post_inventory_movement($1, $2, n.delta, n.reason::inventory_reason, NULL, 'variant_editor',
              NULL, $4, 'Changed in the variant editor', NULL, n.variant_id)
       FROM jsonb_to_recordset($3::jsonb) AS n (variant_id uuid, delta int, reason text)`,
    [storeId, productId, JSON.stringify(changes), actorUserId]
  );
}
