/**
 * The database half of the catalog import.
 *
 * Kept in its own module so `./import.ts` — the slicing, cursor and error
 * classification logic — can be unit-tested without dragging the Postgres
 * driver into the test environment. The route wires the two together; tests
 * inject a stub writer and exercise the real slicing logic.
 */

import { db } from '@/lib/database/connection';
import { isDeadImage } from '@/lib/media/references';
import { linkVariant } from '@/lib/shipstation/sync';
import { toStoredWeight } from '@/lib/shipstation/weight';
import type { ShipStationProduct, ProductWriter } from './import';

/**
 * Find or create a category for the store.
 *
 * @param name - Category name from ShipStation
 * @param storeId - Owning store
 * @returns The category id
 */
async function categoryId(name: string, storeId: string): Promise<string> {
  const clean = name.trim() || 'Other';
  const existing = await db.query<{ id: string }>(
    'SELECT id FROM categories WHERE name = $1 AND store_id = $2',
    [clean, storeId]
  );
  if (existing.rows.length > 0) return String(existing.rows[0].id);

  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';
  const created = await db.query<{ id: string }>(
    `INSERT INTO categories (id, store_id, name, slug, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, NOW(), NOW())
     RETURNING id`,
    [storeId, clean, slug]
  );
  return String(created.rows[0].id);
}

/**
 * Write one ShipStation product into `products`, updating when we have seen it
 * before.
 *
 * Matching prefers the ShipStation product id and falls back to SKU, so a
 * catalog previously imported by an older code path does not duplicate. This is
 * what makes re-running a slice safe — the import is idempotent by row identity,
 * not by having been run exactly once.
 *
 * @param product - The product from ShipStation
 * @param storeId - Owning store
 * @param stock - Stock level for the SKU, or null when it could not be looked up
 * @returns Whether a row was written
 */
export const upsertProduct: ProductWriter = async (product, storeId, stock) => {
  const typed = product as ShipStationProduct;
  const sku = (typed.sku ?? '').trim();
  const name = (typed.name ?? '').trim() || sku;
  if (!sku || !name) return false;

  const shipstationId = typed.product_id ? String(typed.product_id) : null;
  // One size of a product that has options is that size, not a product of its own.
  const variant = await db.transaction((tx) => linkVariant(tx, storeId, shipstationId, sku, typed.weight));
  if (variant.outcome !== 'none') return variant.outcome === 'linked';

  // As in the regular sync: the customs value is a declared worth, only used when there is no price.
  const price = Number(typed.price?.amount ?? typed.customs_value?.amount ?? 0) || 0;
  const active = typed.active !== false;
  const category = await categoryId(
    typed.product_category?.name || typed.category || 'Other',
    storeId
  );
  const weight = toStoredWeight(typed.weight);
  const slug = sku.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || sku;

  const existing = await db.query<{ id: string }>(
    `SELECT id FROM products
      WHERE store_id = $1
        AND ((($2::text IS NOT NULL) AND shipstation_product_id = $2) OR lower(sku) = lower($3))
      ORDER BY (shipstation_product_id = $2) DESC NULLS LAST
      LIMIT 1`,
    [storeId, shipstationId, sku]
  );

  await db.transaction(async (tx) => {
    // As in the hourly sync: a link to one of our own images that has been deleted leaves the
    // product's current image alone, and so does an image the merchant chose themselves.
    const deadImage = await isDeadImage(tx, typed.thumbnail_url);
    const image = deadImage ? null : (typed.thumbnail_url ?? null);

    if (existing.rows.length > 0) {
      await tx.query(
        `UPDATE products
            SET shipstation_product_id = COALESCE($2, shipstation_product_id),
                sku = CASE WHEN 'sku' = ANY(field_locks) THEN sku ELSE $3 END,
                name = CASE WHEN 'name' = ANY(field_locks) THEN name ELSE $4 END,
                short_description = CASE WHEN 'short_description' = ANY(field_locks)
                                         THEN short_description ELSE $5 END,
                base_price = CASE WHEN 'base_price' = ANY(field_locks) THEN base_price ELSE $6 END,
                featured_image_url = CASE WHEN 'featured_image_url' = ANY(field_locks) OR $13::boolean
                                          THEN featured_image_url ELSE $7 END,
                is_active = $8, stock_quantity = COALESCE($9::int, stock_quantity),
                category_id = CASE WHEN 'category_id' = ANY(field_locks) THEN category_id ELSE $10 END,
                weight = CASE WHEN 'weight' = ANY(field_locks) THEN weight ELSE COALESCE($11::numeric, weight) END,
                weight_unit = CASE WHEN 'weight' = ANY(field_locks) THEN weight_unit
                                   ELSE COALESCE($12::text, weight_unit) END,
                updated_at = NOW()
          WHERE id = $1 AND store_id = $14`,
        [
          existing.rows[0].id,
          shipstationId,
          sku,
          name,
          typed.description ?? null,
          price,
          image,
          active,
          stock,
          category,
          weight?.value ?? null,
          weight?.unit ?? null,
          deadImage,
          storeId,
        ]
      );
      return;
    }

    await tx.query(
      `INSERT INTO products (
          id, store_id, shipstation_product_id, sku, name, slug, short_description,
          base_price, featured_image_url, is_active, stock_quantity, category_id,
          weight, weight_unit, created_at, updated_at
       ) VALUES (
          gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
          $12::numeric, COALESCE($13::text, 'lb'), NOW(), NOW()
       )`,
      [
        storeId,
        shipstationId,
        sku,
        name,
        slug,
        typed.description ?? null,
        price,
        image,
        active,
        stock ?? 0,
        category,
        weight?.value ?? null,
        weight?.unit ?? null,
      ]
    );
  });
  return true;
};
