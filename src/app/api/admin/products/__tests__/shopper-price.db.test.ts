/**
 * @jest-environment node
 */

/** The admin's prices and margins against what the storefront charges, through the real routes and a real Postgres. */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';

import { GET, PATCH } from '@/app/api/admin/products/[productId]/route';
import { PUT as variantsPut } from '@/app/api/admin/products/[productId]/variants/route';
import { GET as exportCsv } from '@/app/api/admin/products/export/route';
import { GET as list } from '@/app/api/admin/products/route';
import { GET as publicGet } from '@/app/api/stores/[storeId]/products/[productId]/route';
import { requireAuth } from '@/lib/auth/session';
import { resolveUnitPriceCents, shopperPriceSql } from '@/lib/catalog/shopperPrice';
import { readProductVariants } from '@/lib/catalog/variants.db';
import { db } from '@/lib/database/connection';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const slug = `price-${storeId}`;

const get = (query = '') => new NextRequest(`http://test/api?${query}`);
const context = (productId: string) => ({ params: Promise.resolve({ productId }) });

type Prices = { base: number; sale?: number; override?: number; cost?: number };
async function product(sku: string, { base, sale, override, cost }: Prices): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, sale_price, override_price, cost_price,
                           stock_quantity, track_inventory, is_active)
     VALUES ($1, $2::text, $2, $3, $4, $5, $6, $7, 2, TRUE, TRUE) RETURNING id`,
    [storeId, sku, `${sku}-${randomUUID()}`, base, sale ?? null, override ?? null, cost ?? null]
  );
  return rows[0].id;
}

const detail = async (id: string) => (await (await GET(get(), context(id))).json()).data.product;
const listed = async (query = '') => (await (await list(get(query))).json()).data;
const skus = async (query: string) => (await listed(query)).products.map((row: { sku: string }) => row.sku);

(isLocal ? describe : describe.skip)('the price a shopper pays, in the admin', () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    (requireAuth as unknown as ReturnType<typeof jest.fn>).mockResolvedValue({ storeId, userId: ownerId });
    await db.query(
      `INSERT INTO users (id, email, first_name, last_name, email_verified, is_active)
       VALUES ($1, $2, 'Price', 'Test', TRUE, TRUE)`,
      [ownerId, `${slug}@example.test`]
    );
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public)
       VALUES ($1, $2, 'Prices', $3, TRUE, TRUE)`,
      [storeId, ownerId, slug]
    );
    /* Cost 90 sits between the sale price and the override, so using the wrong one flips the answer. */
    ids.override = await product('override', { base: 100, sale: 80, override: 120, cost: 90 });
    ids.sale = await product('sale', { base: 100, sale: 80, cost: 90 });
    ids.base = await product('base', { base: 100, cost: 90 });
    ids.loss = await product('loss', { base: 100, override: 60, cost: 90 });
  });

  afterAll(async () => {
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  it('is one rule in SQL and in TypeScript, with zero and negative amounts not counting', async () => {
    const amounts = [null, -5, 0, 40, 120];
    for (const override_price of amounts) {
      for (const sale_price of amounts) {
        const row = { override_price, sale_price, base_price: 100 };
        const { rows } = await db.query<{ price: string }>(
          `SELECT ${shopperPriceSql('p')} AS price
             FROM (SELECT $1::numeric AS override_price, $2::numeric AS sale_price, 100::numeric AS base_price) p`,
          [override_price, sale_price]
        );
        expect([row, Math.round(Number(rows[0].price) * 100)]).toEqual([row, resolveUnitPriceCents(row)]);
      }
    }
  });

  it.each([
    ['override', 120, 25, false],
    ['sale', 80, -12.5, true],
    ['base', 100, 10, false],
    ['loss', 60, -50, true]
  ])('agrees with the storefront for %s', async (sku, price, margin, flagged) => {
    const shown = await detail(ids[sku]);
    expect([shown.effective_price, shown.margin_percent]).toEqual([price, margin]);
    expect(shown.needs_attention.includes('negative_margin')).toBe(flagged);

    const row = (await listed()).products.find((entry: { sku: string }) => entry.sku === sku);
    expect([row.effective_price, row.margin_percent, row.inventory_value_at_retail]).toEqual([price, margin, price * 2]);

    const shop = await publicGet(get(), { params: Promise.resolve({ storeId, productId: ids[sku] }) });
    expect(JSON.stringify(await shop.json())).toContain(`"display_price":${price}`);
  });

  it('sorts, filters and counts by it', async () => {
    expect(await skus('sort_by=price&sort_order=desc')).toEqual(['override', 'base', 'sale', 'loss']);
    expect(await skus('sort_by=margin&sort_order=asc')).toEqual(['loss', 'sale', 'base', 'override']);
    expect(await skus('min_price=110')).toEqual(['override']);
    expect(await skus('max_price=70')).toEqual(['loss']);
    expect((await skus('issue=negative_margin')).sort()).toEqual(['loss', 'sale']);

    const { statistics } = await listed();
    expect(statistics.negativeMargin).toBe(2);
    expect(statistics.inventoryValueAtRetail).toBe((120 + 80 + 100 + 60) * 2);
  });

  it('exports the same margin, and leaves the stored prices as they are', async () => {
    const [header, ...lines] = (await (await exportCsv(get())).text()).trim().split(/\r?\n/).map((line) => line.split(','));
    const at = (name: string) => header.findIndex((cell) => cell.replace(/[^\w %]/g, '') === name);
    const row = lines.find((cells) => cells[at('Variant SKU')] === 'override')!;
    expect(row[at('Margin %')]).toBe('25');
    expect([row[at('Variant Price')], row[at('Variant Compare At Price')]].map(Number)).toEqual([80, 100]);
  });

  it('returns the new margin with an edit, for the list to show', async () => {
    const response = await PATCH(
      new NextRequest('http://test/api', { method: 'PATCH', body: JSON.stringify({ cost_price: 60 }) }),
      context(ids.override)
    );
    expect((await response.json()).data.product).toMatchObject({ effective_price: 120, margin_percent: 50 });
  });

  it('describes a product with options by the variants a shopper can see', async () => {
    const id = await product('sized', { base: 20 });
    const before = (await readProductVariants(storeId, id))!;
    const variant = (size: string, priceCents: number, over: Record<string, unknown> = {}) => ({
      options: [size], sku: `sized-${size}`, barcode: null, priceCents, salePriceCents: null, costCents: 900,
      weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true, allowBackorder: false,
      imageMediaId: null, isActive: true, ...over
    });
    const saved = await variantsPut(
      new NextRequest('http://test/api', {
        method: 'PUT',
        body: JSON.stringify({
          version: before.version,
          options: [{ name: 'Size', values: ['S', 'M', 'L'].map((value) => ({ value, swatch: null })) }],
          variants: [
            variant('S', 2000, { id: before.variants[0].id }),
            variant('M', 3000),
            variant('L', 9900, { isActive: false })
          ]
        })
      }),
      context(id)
    );
    expect(saved.status).toBe(200);
    expect(await detail(id)).toMatchObject({
      effective_price: 20, price_max: 30, variant_count: 3, store_slug: slug, stock_status: 'low_stock'
    });
  });
});
