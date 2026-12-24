/**
 * Creating the draft a merchant has reviewed.
 *
 * One transaction: a product without the options that were on screen would look finished and be wrong.
 */

import { AdminApiError } from '@/lib/api/AdminApiError';
import { centsToDecimalString } from '@/lib/billing/money';
import { slugify, uniqueProductSlug } from '@/lib/catalog/slug';
import { saveVariantsSchema } from '@/lib/catalog/variant-schema';
import { readProductVariants, saveProductVariants } from '@/lib/catalog/variants.db';
import { db } from '@/lib/database/connection';
import { mediaUrl } from '@/lib/media/store';

import type { PageDraft } from './draft-schema';

/**
 * Create an unpublished product from a reviewed page.
 *
 * @param storeId - The tenant, from the session.
 * @param userId - Who is saving.
 * @param draft - The validated review.
 * @returns The new product.
 * @throws {AdminApiError} When a category or image is not this store's, or a SKU is taken.
 * @throws {VariantSaveConflict} When a variant's SKU is taken. Nothing is saved in either case.
 */
export async function createDraftFromPage(
  storeId: string,
  userId: string,
  draft: PageDraft
): Promise<{ id: string; name: string }> {
  const skuBase = slugify(draft.name).toUpperCase().slice(0, 20) || 'SKU';
  const generated = `${skuBase}-${Date.now().toString(36).toUpperCase()}`;
  const sku = draft.variants[0]?.sku || draft.sku || generated;

  return db.transaction(async (tx) => {
    // The foreign key refuses another store's category too. This says which field is wrong.
    if (draft.categoryId) {
      const category = await tx.query('SELECT 1 FROM categories WHERE id = $1 AND store_id = $2', [
        draft.categoryId,
        storeId,
      ]);
      if (category.rows.length === 0) throw new AdminApiError('That category no longer exists.', 400);
    }
    // Images are stored on the product as addresses, so nothing but this check knows whose they are.
    const imageIds = [
      ...new Set([...draft.imageIds, ...draft.variants.flatMap(({ imageId }) => (imageId ? [imageId] : []))]),
    ];
    if (imageIds.length > 0) {
      const held = await tx.query(
        'SELECT id FROM product_media WHERE store_id = $1 AND id = ANY($2::uuid[]) FOR KEY SHARE',
        [storeId, imageIds]
      );
      if (held.rows.length < imageIds.length) {
        throw new AdminApiError('One of these images is no longer stored. Save again to copy it again.', 422);
      }
    }
    const taken = await tx.query(
      'SELECT 1 FROM product_variants WHERE store_id = $1 AND lower(sku) = lower($2)',
      [storeId, sku]
    );
    if (taken.rows.length > 0) {
      throw new AdminApiError(`SKU "${sku}" is already used by another product`, 409);
    }

    const money = (cents: number | null): string | null => (cents === null ? null : centsToDecimalString(cents));
    const urls = draft.imageIds.map(mediaUrl);
    /* What was reviewed belongs to the merchant, so a later ShipStation sync of this SKU leaves it. */
    const locks = [
      'name', 'sku',
      ...(draft.priceCents ? ['base_price'] : []),
      ...(urls.length > 0 ? ['featured_image_url'] : []),
      ...(draft.categoryId ? ['category_id'] : []),
    ];
    const inserted = await tx.query<{ id: string; name: string }>(
      `INSERT INTO products (store_id, sku, name, slug, barcode, vendor, product_type, long_description,
                             base_price, cost_price, weight, weight_unit, category_id,
                             featured_image_url, gallery_images, field_locks, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'draft')
       RETURNING id, name`,
      [
        storeId, sku, draft.name, await uniqueProductSlug(storeId, draft.name, undefined, tx),
        draft.barcode || null, draft.vendor || null, draft.productType || null, draft.description || null,
        money(draft.priceCents) ?? '0.00', money(draft.costCents), draft.weight, draft.weightUnit,
        draft.categoryId, urls[0] ?? null, urls, locks,
      ]
    );
    const product = inserted.rows[0];
    if (draft.options.length === 0) return product;

    const before = await readProductVariants(storeId, product.id, tx);
    const body = saveVariantsSchema.safeParse({
      version: before?.version,
      options: draft.options.map(({ name, values }) => ({
        name,
        values: values.map((value) => ({ value, swatch: null })),
      })),
      variants: draft.variants.map((variant, at) => ({
        // The product was created with one variant. The first combination becomes it.
        ...(at === 0 ? { id: before?.variants[0].id } : {}),
        options: variant.options,
        sku: variant.sku || (at === 0 ? sku : `${generated}-${at + 1}`),
        barcode: variant.barcode || null,
        priceCents: variant.priceCents ?? 0,
        salePriceCents: null,
        costCents: variant.costCents,
        weight: draft.weight,
        weightUnit: draft.weightUnit,
        requiresShipping: true,
        trackInventory: true,
        allowBackorder: false,
        imageMediaId: variant.imageId,
        isActive: true,
      })),
    });
    if (!body.success) throw new AdminApiError(body.error.issues[0].message, 400);
    await saveProductVariants(storeId, product.id, body.data, userId, tx);
    return product;
  });
}
