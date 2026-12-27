/** Finding products, and adding one as a draft. */

import * as z from 'zod';
import { AdminApiError } from '@/lib/api/AdminApiError';
import { resolveUnitPriceCents } from '@/lib/catalog/shopperPrice';
import { VariantSaveConflict } from '@/lib/catalog/variants.db';
import { createProductDraft, productDraftSchema, type ProductDraftSaved } from '@/lib/services/productDraft';
import { listProducts, readOptionStock } from '@/lib/services/productList';
import { money, moneySchema } from '../format';
import { ToolError, defineTool, type ToolDefinition } from '../types';
import { clip, clipSku } from './clip';

/** Options shown in one answer, shared between its products. */
const MAX_OPTIONS_SHOWN = 200;
/** Fewest shown of any one product, however many products there are. */
const MIN_OPTIONS_EACH = 10;
const MAX_NEW_OPTIONS_SHOWN = 50;

const stock = z
  .number()
  .int()
  .nullable()
  .describe('Units on hand, as the admin shows, or null when it is not counted. Some may be sold already and waiting to go out');

const searchProducts = defineTool({
  name: 'search_products',
  title: 'Find products',
  description:
    'Finds products by name, SKU or barcode, with their price and stock. ' +
    'Search matches part of a name, or of the SKU or barcode of a product or any of its options. Left out, it lists ' +
    'everything, by name. It covers products on sale unless `status` says otherwise; `all` includes drafts and archived ones. ' +
    'Stock is the units on hand, as the admin shows it. For a product with options, `price` is the lowest, `stock` is ' +
    'all options added up, and `options` has each one. ' +
    'It cannot change anything: `admin_url` opens the page that can. For what sold best, use get_sales_report.',
  example: 'How many of the black tote do I have left?',
  scope: 'products:read',
  writes: false,
  idempotent: true,
  input: z.object({
    search: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'draft', 'all']).default('active'),
    page: z.number().int().min(1).max(10_000).default(1),
    page_size: z.number().int().min(1).max(50).default(20),
  }),
  output: z.object({
    found: z.number().int().describe('How many match, on every page together'),
    page: z.number().int(),
    pages: z.number().int(),
    products: z.array(
      z.object({
        name: z.string(),
        sku: z.string().describe('With options, the first one’s'),
        barcode: z.string().nullable(),
        status: z.string().describe('active, draft or archived. Shoppers see only active products'),
        category: z.string().nullable(),
        price: moneySchema.describe('What a shopper pays now, with any sale taken off'),
        stock,
        stock_status: z.string().describe('in_stock, low_stock, out_of_stock or not_tracked. One low option makes the product low'),
        options: z.array(
          z.object({
            title: z.string().describe('Such as “Black / XL”'),
            sku: z.string(),
            barcode: z.string().nullable(),
            price: moneySchema,
            stock,
            hidden: z.boolean().describe('Switched off, so shoppers cannot choose it'),
          })
        ),
        options_not_shown: z.number().int(),
        admin_url: z.string(),
      })
    ),
  }),
  async run({ store, origin }, input) {
    const { rows, total } = await listProducts(
      store.id,
      { nameOrCode: input.search, status: input.status === 'all' ? undefined : input.status },
      { sort: 'name', direction: 'ASC', limit: input.page_size, offset: (input.page - 1) * input.page_size }
    );
    const each = Math.max(MIN_OPTIONS_EACH, Math.floor(MAX_OPTIONS_SHOWN / Math.max(1, rows.length)));
    const choices = await readOptionStock(store.id, rows.map(({ id }) => id), each, input.search);

    return {
      data: {
        found: total,
        page: input.page,
        pages: Math.ceil(total / input.page_size),
        products: rows.map((row) => {
          const { options, total: count } = choices.get(row.id) ?? { options: [], total: 0 };
          return {
            name: clip(row.name) ?? clipSku(row.sku),
            sku: clipSku(row.sku),
            barcode: clip(row.barcode),
            status: row.status,
            category: clip(row.category_name),
            price: money(resolveUnitPriceCents(row), store.currency),
            stock: row.stock_status === 'not_tracked' ? null : row.stock_quantity,
            stock_status: row.stock_status,
            options: options.map((option) => ({
              title: clip(option.title) ?? clipSku(option.sku),
              sku: clipSku(option.sku),
              barcode: clip(option.barcode),
              price: money(option.priceCents, store.currency),
              stock: option.tracked ? option.onHand : null,
              hidden: !option.isActive,
            })),
            options_not_shown: count - options.length,
            admin_url: `${origin}/admin/products/${row.id}`,
          };
        }),
      },
    };
  },
});

/** Say what stopped a save, when it is something the merchant can put right. Anything else is a fault. */
function explain(error: unknown): unknown {
  if (error instanceof AdminApiError || error instanceof VariantSaveConflict) {
    return new ToolError(`${error.message.replace(/\.$/, '')}. Nothing was added.`);
  }
  // Someone else took the SKU or the page address between the check and the save.
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  if (code === '23505' || code === '23P01') {
    return new ToolError('That SKU was just used by another product. Nothing was added. Try again, or give a different SKU.');
  }
  return error;
}

const createProduct = defineTool({
  name: 'create_product',
  title: 'Add a draft product',
  description:
    'Adds a product as a draft, which shoppers cannot see. ' +
    'It never publishes: the merchant does that in the admin, at `admin_url`, where pictures and stock are added too. ' +
    'Only the name is needed. Do not make up a price, cost, SKU, weight or description: ask, or leave it out. ' +
    'Stock starts at zero. Text is plain, without HTML, links or web addresses. ' +
    'A SKU another product uses is refused. Calling it again adds a second product, so check with search_products ' +
    'before trying again. It cannot change a product that already exists.',
  example: 'Add a linen tote at $28, in natural and black',
  scope: 'products:write',
  writes: true,
  idempotent: false,
  input: productDraftSchema,
  output: z.object({
    name: z.string(),
    status: z.literal('draft'),
    variants: z
      .array(z.object({ title: z.string().nullable(), sku: z.string(), price: moneySchema.nullable() }))
      .describe('What was made, one for each combination of options'),
    variants_not_shown: z.number().int(),
    admin_url: z.string().describe('Where the merchant finishes and publishes it'),
    still_to_do: z.string(),
  }),
  async run({ principal, store, origin }, input) {
    let saved: ProductDraftSaved;
    try {
      saved = await createProductDraft(store.id, principal.userId, input);
    } catch (error) {
      throw explain(error);
    }
    const unpriced = saved.variants.some(({ priceCents }) => !priceCents);
    return {
      data: {
        name: saved.name,
        status: 'draft' as const,
        variants: saved.variants.slice(0, MAX_NEW_OPTIONS_SHOWN).map(({ title, sku, priceCents }) => ({
          title,
          sku,
          price: priceCents === null ? null : money(priceCents, store.currency),
        })),
        variants_not_shown: Math.max(0, saved.variants.length - MAX_NEW_OPTIONS_SHOWN),
        admin_url: `${origin}/admin/products/${saved.id}`,
        still_to_do: `It is a draft with no pictures and no stock${unpriced ? ', and a price is missing' : ''}. Finish it in the admin, then publish it there.`,
      },
      record: { type: 'product', id: saved.id },
    };
  },
});

/** Finding products, and adding a draft. */
export const productTools: readonly ToolDefinition[] = [searchProducts, createProduct];
