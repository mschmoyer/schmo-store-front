/**
 * @jest-environment node
 */

/**
 * Repeated catalogue syncs against products that were given options, on a real Postgres.
 *
 * Built from a store that reported 7 SKU issues, then 13 on the next sync, with nothing changed. The
 * fake sends product ids as integers, as ShipStation's reference has them. Every earlier fake sent
 * strings, which is how `'1001' === 1001` got through.
 */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';

import { Client } from 'pg';

import { saveVariantsSchema } from '@/lib/catalog/variant-schema';
import { readProductVariants, saveProductVariants } from '@/lib/catalog/variants.db';
import { db } from '@/lib/database/connection';

import { syncInventoryPage, syncProductsPage } from '../sync';

const { relink, parseArgs } = createRequire(__filename)(
  path.join(process.cwd(), 'scripts', 'relink-shipstation-product.js')
);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const suite = isLocal ? describe : describe.skip;
const ownerId = randomUUID();
let storeId: string;

const TEE = 'SORTALIS-TEE-BLK';
const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
const BASE_ID = 1000;

type Rec = { product_id: number; sku: string | null; name: string; active?: boolean };
const record = (product_id: number, sku: string | null, over: Partial<Rec> = {}): Rec => ({ product_id, sku, name: `SS ${sku}`, ...over });
const base = record(BASE_ID, TEE);
/** 1001 for XS up to 1007 for 3XL. */
const sizes = SIZES.map((size, at) => record(BASE_ID + 1 + at, `${TEE}-${size}`));

const network = (body: unknown) => ({
  fetchImpl: (async () => Response.json(body)) as unknown as typeof fetch,
  sleepImpl: async () => undefined
});
const sync = (...products: Rec[]) => syncProductsPage('key', storeId, 1, network({ products }));

/**
 * Give a synced product one option, as the editor does: one variant keeps the product's stock,
 * history and ShipStation link.
 */
async function addOption(sku: string, values: string[], keeps: string, skuFor: (value: string) => string): Promise<void> {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM products WHERE store_id = $1 AND sku = $2', [storeId, sku]);
  const before = (await readProductVariants(storeId, rows[0].id))!;
  await saveProductVariants(storeId, rows[0].id, saveVariantsSchema.parse({
    version: before.version,
    options: [{ name: 'Option', values: values.map((value) => ({ value, swatch: null })) }],
    variants: values.map((value) => ({
      ...(value === keeps ? { id: before.variants[0].id } : {}),
      options: [value], sku: skuFor(value), barcode: null, priceCents: 2000, salePriceCents: null, costCents: null,
      weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true, allowBackorder: false,
      imageMediaId: null, isActive: true
    }))
  }), null);
}

const teeInSizes = async (): Promise<void> => {
  await sync(base);
  await addOption(TEE, SIZES, '2XL', (size) => `${TEE}-${size}`);
};

/** Every SKU here with its ShipStation id. */
async function links(): Promise<Record<string, string | null>> {
  const { rows } = await db.query<{ sku: string; link: string | null }>(
    'SELECT sku, shipstation_product_id AS link FROM product_variants WHERE store_id = $1 ORDER BY sku', [storeId]);
  return Object.fromEntries(rows.map((row) => [row.sku, row.link]));
}

/** Everything a repair must leave alone. */
async function history(): Promise<unknown> {
  const read = async (sql: string) => (await db.query(sql, [storeId])).rows;
  return [
    await read('SELECT variant_id, location_id, on_hand, committed, unavailable FROM inventory_levels WHERE store_id = $1 ORDER BY variant_id'),
    await read('SELECT * FROM inventory_transactions WHERE store_id = $1 ORDER BY sequence'),
    await read('SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.store_id = $1 ORDER BY oi.id'),
    await read('SELECT id, product_id, sku, title, base_price, is_active FROM product_variants WHERE store_id = $1 ORDER BY id'),
    await read('SELECT id, sku, name, status, stock_quantity FROM products WHERE store_id = $1 ORDER BY id')
  ];
}

suite('ShipStation product links', () => {
  beforeAll(async () => {
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `links-${ownerId}@example.test`, 'L']);
  });

  beforeEach(async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    storeId = randomUUID();
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
       VALUES ($1, $2, 'Links', $3, TRUE, TRUE, TRUE)`, [storeId, ownerId, `links-${storeId}`]);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
  });

  afterAll(async () => {
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  });

  it('gives the same answer every time nothing has changed', async () => {
    await teeInSizes();
    const passes = [];
    for (let pass = 0; pass < 3; pass += 1) passes.push(await sync(base, ...sizes));

    const expected = [
      `${TEE}-2XL here has an old link to ShipStation's ${TEE} (ID 1000). ShipStation's ${TEE}-2XL is ID 1006. ` +
        'Stock and orders go by SKU, so they are not affected.'
    ];
    expect(passes.map((pass) => pass.warnings)).toEqual([expected, expected, expected]);
    expect(passes.map((pass) => pass.added)).toEqual([0, 0, 0]);
    // The old link is reported, not moved.
    expect(await links()).toEqual({
      [`${TEE}-XS`]: '1001', [`${TEE}-S`]: '1002', [`${TEE}-M`]: '1003', [`${TEE}-L`]: '1004',
      [`${TEE}-XL`]: '1005', [`${TEE}-2XL`]: '1000', [`${TEE}-3XL`]: '1007'
    });
  });

  it('says nothing about a first size that kept its SKU and its link', async () => {
    const hat = record(2000, 'HAT001');
    await sync(hat);
    await addOption('HAT001', ['Black', 'Red'], 'Black', (color) => (color === 'Black' ? 'HAT001' : 'HAT001-RED'));
    for (let pass = 0; pass < 2; pass += 1) {
      expect(await sync(hat, record(2001, 'HAT001-RED'))).toMatchObject({ updated: 2, warnings: [] });
    }
  });

  it('counts stock onto the right size even while its link is old', async () => {
    await teeInSizes();
    await sync(base, ...sizes);
    await syncInventoryPage('key', storeId, 1, network({ inventory: [
      { sku: TEE, on_hand: 40, available: 40 }, { sku: `${TEE}-2XL`, on_hand: 3, available: 3 }] }));
    const { rows } = await db.query('SELECT sku, on_hand FROM variant_stock WHERE store_id = $1 AND on_hand <> 0', [storeId]);
    expect(rows).toEqual([{ sku: `${TEE}-2XL`, on_hand: 3 }]);
  });

  it.each([['a plain product', false], ['a size', true]])('tells a real duplicate from a replaced record, for %s', async (_, sized) => {
    await sync(record(2000, 'BND 1.00'));
    if (sized) await addOption('BND 1.00', ['1', '5'], '1', (value) => `BND ${value}.00`);
    for (let pass = 0; pass < 2; pass += 1) {
      expect((await sync(record(2000, 'BND 1.00'), record(2009, 'BND 1.00'))).warnings).toEqual([
        expect.stringContaining('ShipStation has 2 products with SKU BND 1.00 (IDs 2000, 2009)')]);
      expect((await sync(record(2009, 'BND 1.00'))).warnings).toEqual([
        expect.stringContaining('BND 1.00 here has an old link to a product ShipStation no longer lists (ID 2000)')]);
    }
    expect((await links())['BND 1.00']).toBe('2000');
  });

  it('reports one old link for a plain product whose SKU the merchant changed', async () => {
    await sync(record(2000, 'OLD'));
    await db.query(`UPDATE products SET sku = 'NEW', field_locks = ARRAY['sku'] WHERE store_id = $1`, [storeId]);
    expect((await sync(record(2000, 'OLD'))).warnings).toEqual([expect.stringContaining('NEW here is OLD in ShipStation')]);
    expect((await sync(record(2000, 'OLD'), record(2001, 'NEW'))).warnings).toEqual([
      expect.stringContaining("NEW here has an old link to ShipStation's OLD (ID 2000). ShipStation's NEW is ID 2001.")]);
  });

  it('does not tell a merchant to reuse a SKU that another product here has', async () => {
    await teeInSizes();
    await db.query(`INSERT INTO products (store_id, sku, name, slug, base_price) VALUES ($1, $2, 'Base', 'base', 20)`, [storeId, TEE]);
    expect((await sync(base)).warnings).toEqual([
      `ShipStation's ${TEE} was linked to ${TEE}-2XL here, but ${TEE} is another item here. Check which is right.`]);
  });

  it('imports a product with no SKU under its id instead of failing the page', async () => {
    expect(await sync(record(2000, null), record(2001, 'AFTER'))).toMatchObject({ added: 2, warnings: [] });
    expect(await links()).toEqual({ 2000: '2000', AFTER: '2001' });
  });

  describe('repairing an old link', () => {
    const options = (over = {}) => ({ store: storeId, sku: `${TEE}-2XL`, from: '1000', to: '1006', confirm: true, ...over });
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    const run = (over = {}) => relink(client, options(over));
    beforeAll(() => client.connect());
    afterAll(() => client.end());

    /** A size sold and counted under its old link. */
    async function sold(): Promise<void> {
      await teeInSizes();
      await sync(base, ...sizes);
      await syncInventoryPage('key', storeId, 1, network({ inventory: [{ sku: `${TEE}-2XL`, on_hand: 3, available: 3 }] }));
      const { rows: [variant] } = await db.query<{ id: string; product_id: string }>(
        'SELECT id, product_id FROM product_variants WHERE store_id = $1 AND sku = $2', [storeId, `${TEE}-2XL`]);
      const { rows: [order] } = await db.query<{ id: string }>(
        `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
                             shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city,
                             shipping_state, shipping_postal_code, status, payment_status, subtotal, total_amount)
         VALUES ($1, $2, 'a@example.test', 'A', 'B', 'A', 'B', '1 St', 'Austin', 'TX', '78701',
                 'confirmed', 'paid', 20, 20) RETURNING id`, [storeId, `L-${storeId.slice(0, 8)}`]);
      await db.query(
        `INSERT INTO order_items (store_id, order_id, product_id, variant_id, product_sku, product_name, unit_price, quantity, total_price)
         VALUES ($1, $2, $3, $4, $5, 'Tee', 20, 1, 20)`, [storeId, order.id, variant.product_id, variant.id, `${TEE}-2XL`]);
    }

    it('moves that link and nothing else, and only when confirmed', async () => {
      await sold();
      const [before, stored] = [await history(), await links()];
      expect(await run({ confirm: false })).toMatchObject({ written: false });
      expect(await links()).toEqual(stored);

      expect(await run()).toEqual({ item: `${TEE}-2XL (SS ${TEE}, 2XL)`, written: true });
      expect(await links()).toEqual({ ...stored, [`${TEE}-2XL`]: '1006' });
      expect(await history()).toEqual(before);

      // With the old base gone from ShipStation's list, nothing is left to say.
      expect(await sync(...sizes)).toMatchObject({ added: 0, warnings: [] });
      // Still listed, it comes in as a product of its own: hidden when it is inactive there.
      expect(await sync({ ...base, active: false }, ...sizes)).toMatchObject({ added: 1, warnings: [] });
      const { rows } = await db.query('SELECT status, is_active FROM products WHERE store_id = $1 AND sku = $2', [storeId, TEE]);
      expect(rows).toEqual([{ status: 'draft', is_active: false }]);
    });

    it('works on a product without options', async () => {
      await sync(record(2000, 'HAT001'));
      await run({ sku: 'hat001', from: '2000', to: '2009' });
      expect(await links()).toEqual({ HAT001: '2009' });
      expect((await sync(record(2009, 'HAT001'))).warnings).toEqual([]);
    });

    it.each([
      [{ from: '999' }, 'is linked to 1000, not 999'],
      [{ to: '1001' }, `1001 is already linked to ${TEE}-XS`],
      [{ to: '1000' }, 'are the same ID'],
      [{ sku: 'NOPE' }, 'No item with SKU NOPE'],
      [{ store: 'no-such-store' }, 'No store "no-such-store"']
    ])('refuses %j', async (over, message) => {
      await sold();
      const stored = await links();
      await expect(run(over)).rejects.toThrow(message);
      expect(await links()).toEqual(stored);
    });

    it('shows by default, and refuses half an instruction', () => {
      const argv = ['--store', 's', '--sku', 'A 1', '--from', '1', '--to', '2'];
      expect(parseArgs(argv)).toEqual({ store: 's', sku: 'A 1', from: '1', to: '2', confirm: false });
      expect(parseArgs([...argv, '--confirm']).confirm).toBe(true);
      expect(() => parseArgs(argv.slice(0, 6))).toThrow('Usage');
      expect(() => parseArgs([...argv, '--force'])).toThrow('Unknown argument');
    });
  });
});
