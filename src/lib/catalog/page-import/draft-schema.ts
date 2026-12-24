/**
 * What the review screen sends to create a draft.
 *
 * There is no status, stock or image address here, and unknown keys are refused. The importer cannot
 * publish, cannot claim stock, and cannot link to an image on somebody else's server.
 */

import { z } from 'zod';

import { MAX_OPTIONS } from '@/lib/catalog/variants';

import { MAX_DRAFT_IMAGES, MAX_PAGE_VARIANTS } from './types';

const cents = z.number().int().min(0).max(100_000_000).nullable();
const text = (limit: number) => z.string().trim().max(limit);

export const pageDraftSchema = z
  .object({
    name: text(300).min(1, 'Give the product a name'),
    description: text(20_000),
    sku: text(100),
    barcode: text(100),
    vendor: text(200),
    productType: text(200),
    categoryId: z.string().uuid().nullable(),
    priceCents: cents,
    costCents: cents,
    weight: z.number().positive().max(99_999).nullable(),
    weightUnit: z.enum(['lb', 'oz', 'kg', 'g']),
    /** Images already copied into this store's library, in order. */
    imageIds: z.array(z.string().uuid()).max(MAX_DRAFT_IMAGES, `Choose at most ${MAX_DRAFT_IMAGES} images`),
    /** Empty for a product with no options. The rules between these two are `saveVariantsSchema`'s. */
    options: z
      .array(z.object({ name: text(60), values: z.array(text(120)).min(1).max(MAX_PAGE_VARIANTS) }).strict())
      .max(MAX_OPTIONS),
    variants: z
      .array(
        z
          .object({
            options: z.array(text(120)).max(MAX_OPTIONS),
            sku: text(100),
            barcode: text(100),
            priceCents: cents,
            costCents: cents,
            imageId: z.string().uuid().nullable(),
          })
          .strict()
      )
      .max(MAX_PAGE_VARIANTS),
  })
  .strict();

/** A reviewed draft. */
export type PageDraft = z.infer<typeof pageDraftSchema>;
