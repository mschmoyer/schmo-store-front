/**
 * Creating a draft from what a merchant told a connected assistant.
 *
 * The words may have come from a web page the assistant read, so they are treated as the page importer treats
 * a page: plain text only, no address of any kind, and no status, stock or picture to set. The save is the
 * importer's too.
 */

import * as z from 'zod';
import { suggestSku } from '@/lib/catalog/suggest-sku';
import { AdminApiError } from '@/lib/api/AdminApiError';
import { createDraftFromPage } from '@/lib/catalog/page-import/draft.db';
import { pageDraftSchema, type PageDraft } from '@/lib/catalog/page-import/draft-schema';
import { toLine, toPlainText } from '@/lib/catalog/page-import/text';
import { MAX_PAGE_VARIANTS } from '@/lib/catalog/page-import/types';
import { slugify } from '@/lib/catalog/slug';
import { MAX_OPTIONS, allCombinations, countCombinations, variantTitle } from '@/lib/catalog/variants';
import { db } from '@/lib/database/connection';

const MAX_TEXT = 20_000;
const TAG = /<[a-z/!?]/i;
/**
 * A web address, or Markdown that could hold one. The admin's description editor previews Markdown, and would
 * load a picture from any address in it.
 */
const ADDRESS = /:\/\/|\bwww\.|\]\(|\]:/i;

/** Text without markup or an address, however it was escaped. */
const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((text) => !TAG.test(text), 'Send plain text, without HTML tags')
    .refine((text) => !ADDRESS.test(toPlainText(text, MAX_TEXT)), 'Leave out web addresses, links and pictures');

const price = z.number().int().min(0).max(100_000_000);
const { weight, weightUnit } = pageDraftSchema.shape;

/** What can be said about a new product. Unknown keys are refused: there is nowhere to put a status or a picture. */
export const productDraftSchema = z.strictObject({
  name: plain(300).min(1, 'Give the product a name'),
  description: plain(MAX_TEXT).optional().describe('Plain text. A blank line starts a new paragraph.'),
  price_cents: price.optional().describe('In cents: 2800 is $28.00. Leave out when it is not known.'),
  cost_cents: price.optional().describe('What one costs the merchant, in cents. Shoppers never see it.'),
  sku: plain(100).optional().describe('Made from the name when left out.'),
  barcode: plain(100).optional(),
  vendor: plain(200).optional(),
  product_type: plain(200).optional(),
  category: plain(255).optional().describe('The name of a category this store already has.'),
  weight: z.strictObject({ value: weight.unwrap(), unit: weightUnit }).optional().describe('Of one unit.'),
  options: z
    .array(
      z.strictObject({
        name: plain(60).min(1).describe('Such as “Size”'),
        values: z.array(plain(120).min(1)).min(1).max(MAX_PAGE_VARIANTS).describe('Such as “S”, “M”, “L”'),
      })
    )
    .max(MAX_OPTIONS)
    .optional()
    .describe('What a shopper chooses between.'),
  variants: z
    .array(
      z.strictObject({
        options: z.array(plain(120).min(1)).min(1).max(MAX_OPTIONS).describe('One value for each option, in the same order.'),
        sku: plain(100).optional(),
        barcode: plain(100).optional(),
        price_cents: price.optional().describe('Only when it differs from the product’s.'),
        cost_cents: price.optional(),
      })
    )
    .min(1)
    .max(MAX_PAGE_VARIANTS)
    .optional()
    .describe('Only for combinations with their own price, SKU or barcode, or when some are not sold. Left out, every combination is made. Given, only these are.'),
});

/** {@link productDraftSchema}, checked. */
export type ProductDraftInput = z.output<typeof productDraftSchema>;

/** The draft as saved. */
export interface ProductDraftSaved {
  readonly id: string;
  readonly name: string;
  /** One per combination, or a single untitled one. */
  readonly variants: readonly { readonly title: string | null; readonly sku: string; readonly priceCents: number | null }[];
}

/** Find a category by name. Two branches of the tree can hold the same name. */
async function findCategory(storeId: string, name: string): Promise<string> {
  const { rows } = await db.query<{ id: string; name: string; matches: boolean }>(
    `SELECT id, name, lower(name) = lower($2::text) AS matches FROM categories
      WHERE store_id = $1 ORDER BY matches DESC, is_active DESC, name, id LIMIT 20`,
    [storeId, name]
  );
  const found = rows.filter(({ matches }) => matches);
  if (found.length === 1) return found[0].id;
  if (found.length > 1) {
    throw new AdminApiError(`This store has more than one category called “${name}”. Leave it out, and choose one in the admin.`);
  }
  throw new AdminApiError(
    rows.length === 0
      ? 'This store has no categories yet. Leave it out.'
      : `This store has no category called “${name}”. Some it has: ${rows.map((row) => row.name.slice(0, 60)).join(', ')}. Use one of these, or leave it out.`
  );
}

/** The SKUs in a store that begin the way made-up ones will, so that those can step around them. */
async function skusLike(storeId: string, base: string): Promise<string[]> {
  const { rows } = await db.query<{ sku: string }>(
    'SELECT lower(sku) AS sku FROM product_variants WHERE store_id = $1 AND starts_with(lower(sku), lower($2::text))',
    [storeId, base]
  );
  return rows.map(({ sku }) => sku);
}

/**
 * Save a new product as a draft.
 *
 * @param storeId - The tenant.
 * @param userId - Who allowed it.
 * @param input - The product, checked by {@link productDraftSchema}.
 * @returns What was saved. Never published, and with no stock.
 * @throws {AdminApiError} With what to fix. Nothing is saved.
 * @throws {VariantSaveConflict} When an option's SKU is taken. Nothing is saved.
 */
export async function createProductDraft(
  storeId: string,
  userId: string,
  input: ProductDraftInput
): Promise<ProductDraftSaved> {
  const line = (text: string | undefined): string => toLine(text ?? '', 300);
  const options = (input.options ?? []).map(({ name, values }) => ({ name: line(name), values: values.map(line) }));
  if (input.variants && options.length === 0) {
    throw new AdminApiError('These variants need options, such as “Size”, to tell them apart.');
  }

  const asked = options.map(({ values }) => ({ values: values.map((value) => ({ value, swatch: null })) }));
  if (!input.variants && countCombinations(asked) > MAX_PAGE_VARIANTS) {
    throw new AdminApiError(
      `These options make ${countCombinations(asked).toLocaleString('en-US')} combinations. The most that can be added this way is ${MAX_PAGE_VARIANTS}. Add this product in the admin instead.`
    );
  }
  const wanted: NonNullable<ProductDraftInput['variants']> =
    input.variants ?? allCombinations(asked).map((values) => ({ options: values }));

  const name = line(input.name);
  if (!name) throw new AdminApiError('Give the product a name.');
  const given = line(input.sku);
  const base = given || slugify(name).toUpperCase().slice(0, 20) || 'SKU';
  /* A SKU nobody asked for steps around the ones in use. One that was asked for is refused when it is taken,
   * which also stops a repeated request from adding the product twice. */
  const taken = new Set(given ? [] : await skusLike(storeId, base));
  for (const { sku } of wanted) if (sku) taken.add(line(sku).toLowerCase());

  const variants = wanted.map((variant) => {
    const values = variant.options.map(line);
    return {
      options: values,
      sku: line(variant.sku) || suggestSku(base, values, taken),
      barcode: line(variant.barcode),
      priceCents: variant.price_cents ?? input.price_cents ?? null,
      costCents: variant.cost_cents ?? input.cost_cents ?? null,
      imageId: null,
    };
  });
  const sku = variants[0]?.sku ?? (given || suggestSku(base, [], taken));

  const draft: PageDraft = {
    name,
    description: toPlainText(input.description ?? '', MAX_TEXT),
    sku,
    barcode: line(input.barcode),
    vendor: line(input.vendor),
    productType: line(input.product_type),
    categoryId: input.category ? await findCategory(storeId, line(input.category)) : null,
    priceCents: input.price_cents ?? null,
    costCents: input.cost_cents ?? null,
    weight: input.weight?.value ?? null,
    weightUnit: input.weight?.unit ?? 'lb',
    imageIds: [],
    options,
    variants,
  };
  const product = await createDraftFromPage(storeId, userId, draft);

  return {
    ...product,
    variants:
      variants.length > 0
        ? variants.map(({ options: values, sku: own, priceCents }) => ({
            title: variantTitle(values),
            sku: own,
            priceCents,
          }))
        : [{ title: null, sku, priceCents: draft.priceCents }],
  };
}
