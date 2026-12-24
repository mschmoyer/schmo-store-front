/**
 * What the admin may send when saving a product's options and variants.
 *
 * The database refuses most of this too. It is checked here as well so that a mistake can be pointed
 * at a row and a column instead of arriving as a constraint name.
 */

import { z } from 'zod';

import { parseSourcingUrl } from './sourcing';
import { MAX_OPTIONS, MAX_VARIANTS, combinationKey } from './variants';

const cents = z.number().int().min(0).max(100_000_000);

/** `guid`, not `uuid`: Postgres stores any UUID shape, and `uuid` refuses the ones outside RFC 9562. */
const rowId = z.guid();

const optionValueSchema = z
  .object({
    id: rowId.optional(),
    value: z.string().trim().min(1, 'A value cannot be blank').max(120),
    swatch: z
      .string()
      .trim()
      .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Use a hex color such as #4a5d4f')
      .nullable(),
  })
  .strict();

const optionSchema = z
  .object({
    id: rowId.optional(),
    name: z.string().trim().min(1, 'An option needs a name').max(60),
    values: z.array(optionValueSchema).min(1, 'An option needs at least one value').max(MAX_VARIANTS),
  })
  .strict();

const variantSchema = z
  .object({
    /** Present for a variant that already exists. Keeping it is what keeps its stock and history. */
    id: rowId.optional(),
    /** One value per option, in option order. */
    options: z.array(z.string().trim().min(1).max(120)).max(MAX_OPTIONS),
    sku: z.string().trim().min(1, 'Every variant needs a SKU').max(255),
    barcode: z.string().trim().max(255).nullable(),
    priceCents: cents,
    salePriceCents: cents.nullable(),
    costCents: cents.nullable(),
    weight: z.number().min(0).max(99_999).nullable(),
    weightUnit: z.enum(['lb', 'oz', 'kg', 'g']),
    requiresShipping: z.boolean(),
    trackInventory: z.boolean(),
    allowBackorder: z.boolean(),
    imageMediaId: rowId.nullable(),
    isActive: z.boolean(),
    /** The variant's own supplier page. Null uses the product's; left out keeps what is stored. */
    sourcingUrl: z
      .string()
      .nullable()
      .transform((value, ctx) => {
        const parsed = parseSourcingUrl(value ?? '');
        if (parsed.error === undefined) return parsed.url;
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error });
        return z.NEVER;
      })
      .optional(),
    /**
     * A change of stock, as what the merchant saw and what they typed. The difference is what gets
     * applied, so a sale made while the page was open is not undone by saving it.
     */
    stock: z
      .object({
        from: z.number().int().min(-1_000_000).max(10_000_000),
        to: z.number().int().min(0).max(10_000_000),
      })
      .strict()
      .optional(),
  })
  .strict();

export const saveVariantsSchema = z
  .object({
    /** From the read this edit started with. */
    version: z.string().min(1).max(64),
    options: z.array(optionSchema).max(MAX_OPTIONS, `A product can have at most ${MAX_OPTIONS} options`),
    variants: z
      .array(variantSchema)
      .min(1, 'A product needs at least one variant')
      .max(MAX_VARIANTS, `A product can have at most ${MAX_VARIANTS.toLocaleString('en-US')} variants`),
    /** Set once the merchant has seen which variants this removes. */
    confirmRemoval: z.boolean().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const issue = (path: (string | number)[], message: string): void =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

    if (body.options.length === 0 && body.variants.length > 1) {
      issue(['options'], 'Add an option to tell these variants apart');
    }

    if (body.options.length === 0 && body.variants.some((variant) => !variant.id)) {
      issue(['variants', 0, 'id'], 'Removing every option keeps one of the existing variants');
    }

    const names = new Set<string>();
    const allowed = body.options.map((option, at) => {
      const name = option.name.toLowerCase();
      if (names.has(name)) issue(['options', at, 'name'], `"${option.name}" is used twice`);
      names.add(name);

      const values = new Set<string>();
      option.values.forEach((entry, index) => {
        const value = entry.value.toLowerCase();
        if (values.has(value)) {
          issue(['options', at, 'values', index], `"${entry.value}" is listed twice`);
        }
        values.add(value);
      });
      return values;
    });

    const skus = new Set<string>();
    const ids = new Set<string>();
    const combinations = new Set<string>();
    body.variants.forEach((variant, at) => {
      const sku = variant.sku.toLowerCase();
      if (skus.has(sku)) issue(['variants', at, 'sku'], `SKU "${variant.sku}" is used twice`);
      skus.add(sku);

      if (variant.id) {
        if (ids.has(variant.id)) issue(['variants', at, 'id'], 'This variant is listed twice');
        ids.add(variant.id);
      }

      if (variant.options.length !== allowed.length) {
        issue(['variants', at, 'options'], 'Every variant needs a value for every option');
      }
      variant.options.forEach((value, index) => {
        if (allowed[index] && !allowed[index].has(value.toLowerCase())) {
          issue(['variants', at, 'options'], `"${value}" is not a ${body.options[index].name}`);
        }
      });

      const key = combinationKey(variant.options);
      if (combinations.has(key)) {
        issue(['variants', at, 'options'], `${variant.options.join(' / ')} is listed twice`);
      }
      combinations.add(key);

      if (variant.salePriceCents !== null && variant.salePriceCents >= variant.priceCents) {
        issue(['variants', at, 'salePriceCents'], 'A sale price must be below the price');
      }
    });
  });

/** A validated save. */
export type SaveVariantsBody = z.infer<typeof saveVariantsSchema>;
