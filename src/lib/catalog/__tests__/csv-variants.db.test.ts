/**
 * @jest-environment node
 */

/** Products with options through the real export and import routes, against a real Postgres. */

jest.unmock('@/lib/database/connection');
jest.mock('../../auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';

import { GET as exportProducts } from '@/app/api/admin/products/export/route';
import { POST as importProducts } from '@/app/api/admin/products/import/route';
import { requireAuth } from '@/lib/auth/session';
import { db, getPool } from '@/lib/database/connection';

import { parseCsv, csvRow } from '../csv';
import { readProductVariants } from '../variants.db';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const otherStoreId = randomUUID();

const signIn = (store: string) =>
  (requireAuth as unknown as { mockResolvedValue(value: unknown): void }).mockResolvedValue({ storeId: store, userId: ownerId });

interface Report {
  summary: { created: number; updated: number; skipped: number; failed: number; variants_left_unchanged: number };
  results: { line: number; action: string; message?: string }[];
}

/** Import CSV text and return the report. */
async function load(csv: string, dryRun = false): Promise<Report> {
  const response = await importProducts(
    new NextRequest(`http://localhost/api?dry_run=${dryRun}`, { method: 'POST', body: csv })
  );
  const body = await response.json();
  expect(body.success).toBe(true);
  return body.data;
}

/** Build a file from rows of named cells. */
function file(rows: Record<string, string | number>[]): string {
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return [csvRow(headers), ...rows.map((row) => csvRow(headers.map((h) => row[h] ?? '')))].join('\n');
}

/** Export the signed-in store, or some of its products. */
async function dump(ids?: string[]): Promise<string> {
  const response = await exportProducts(
    new NextRequest(`http://localhost/api${ids ? `?ids=${ids.join(',')}` : ''}`)
  );
  return response.text();
}

/** Exported records keyed by header. */
function records(csv: string): Record<string, string>[] {
  const [headers, ...rows] = parseCsv(csv);
  return rows.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ''])));
}

/** A product by handle, with its variants. */
async function product(handle: string, store = storeId) {
  const { rows } = await db.query<Record<string, unknown> & { id: string }>(
    'SELECT * FROM products WHERE store_id = $1 AND slug = $2', [store, handle]);
  if (!rows[0]) return null;
  const variants = (await readProductVariants(store, rows[0].id))!;
  return { row: rows[0], ...variants };
}

/** Everything about a store's catalogue that an import could disturb. */
async function snapshot(store = storeId) {
  const products = await db.query('SELECT * FROM products WHERE store_id = $1 ORDER BY id', [store]);
  const variants = await db.query('SELECT * FROM product_variants WHERE store_id = $1 ORDER BY id', [store]);
  const values = await db.query('SELECT * FROM product_option_values WHERE store_id = $1 ORDER BY id', [store]);
  const stock = await db.query('SELECT variant_id, on_hand FROM inventory_levels WHERE store_id = $1 ORDER BY 1', [store]);
  return { products: products.rows, variants: variants.rows, values: values.rows, stock: stock.rows };
}

/** A two-size shirt, as a Shopify file would write it. */
const shirt = (handle: string, over: Record<string, string | number> = {}): Record<string, string | number>[] => [
  {
    Handle: handle, Title: `Shirt ${handle}`, Status: 'active', 'Option1 Name': 'Size', 'Option1 Value': 'S',
    'Variant SKU': `${handle}-S`, 'Variant Price': 20, 'Variant Grams': 170, 'Variant Weight Unit': 'oz', ...over
  },
  {
    Handle: handle, 'Option1 Value': 'M', 'Variant SKU': `${handle}-M`, 'Variant Price': 15,
    'Variant Compare At Price': 22, 'Cost per item': 7.5, 'Variant Barcode': '0001', 'Variant Visible': 'FALSE',
    'Variant Inventory Policy': 'continue'
  }
];

/** Put units on a variant through the ledger. */
const stockUp = (productId: string, variantId: string, units: number) =>
  db.query(
    `SELECT post_inventory_movement($1, $2, $3, 'correction'::inventory_reason, p_variant_id => $4)`,
    [storeId, productId, units, variantId]
  );

(isLocal ? describe : describe.skip)('CSV import and export of products with options', () => {
  beforeAll(async () => {
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `csv-${ownerId}@example.test`, 'C']);
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
         VALUES ($1, $2, 'Csv', $3, TRUE, TRUE, TRUE)`, [id, ownerId, `csv-${id}`]);
    }
  });

  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    await db.query('DELETE FROM job_queue WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await getPool().end();
  });

  beforeEach(() => signIn(storeId));

  it('previews without writing, then creates the product and its variants', async () => {
    const preview = await load(file(shirt('tee')), true);
    expect(preview.summary).toMatchObject({ created: 1, failed: 0 });
    expect(await product('tee')).toBeNull();

    expect((await load(file(shirt('tee')))).summary).toMatchObject({ created: 1, failed: 0 });
    const made = (await product('tee'))!;
    expect(made.options.map((o) => [o.name, o.values.map((v) => v.value)])).toEqual([['Size', ['S', 'M']]]);
    expect(made.variants).toMatchObject([
      { title: 'S', sku: 'tee-S', priceCents: 2000, salePriceCents: null, weight: 6, weightUnit: 'oz', isActive: true, onHand: 0 },
      { title: 'M', sku: 'tee-M', priceCents: 2200, salePriceCents: 1500, costCents: 750, barcode: '0001', isActive: false, allowBackorder: true }
    ]);
  });

  it('writes one row per variant and reads its own file back as no change at all', async () => {
    await db.query(
      `INSERT INTO products (store_id, sku, name, slug, base_price, sale_price, weight, weight_unit, tags, long_description)
       VALUES ($1, '-PLAIN', '-40% Cable', 'cable', 10, 8, 2.5, 'lb', ARRAY['a','b'], E'Line one\\nLine two')`, [storeId]);
    const tee = (await product('tee'))!;
    await stockUp(tee.row.id, tee.variants[0].id, 5);

    const csv = await dump();
    const rows = records(csv).filter((row) => row.Handle === 'tee');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ Title: 'Shirt tee', 'Option1 Name': 'Size', 'Option1 Value': 'S', 'Variant Inventory Qty': '5' });
    expect(rows[1]).toMatchObject({ Title: '', 'Option1 Name': '', 'Option1 Value': 'M', 'Variant Price': '15.00', 'Variant Compare At Price': '22.00' });

    const before = await snapshot();
    const report = await load(csv);
    expect(report.summary).toMatchObject({ created: 0, updated: 0, skipped: 2, failed: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it('round-trips 2,048 variants in three options', async () => {
    const rows: Record<string, string | number>[] = [];
    for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) for (let c = 0; c < 8; c++) {
      rows.push({
        Handle: 'big', ...(rows.length === 0 ? { Title: 'Big', 'Option1 Name': 'A', 'Option2 Name': 'B', 'Option3 Name': 'C' } : {}),
        'Option1 Value': `a${a}`, 'Option2 Value': `b${b}`, 'Option3 Value': `c${c}`,
        'Variant SKU': `big-${a}-${b}-${c}`, 'Variant Price': 9.99, 'Variant Grams': 100
      });
    }
    expect((await load(file(rows))).summary).toMatchObject({ created: 1, failed: 0 });
    const made = (await product('big'))!;
    expect(made.variants).toHaveLength(2048);

    const csv = await dump([made.row.id]);
    expect(records(csv)).toHaveLength(2048);
    const before = await snapshot();
    expect((await load(csv)).summary).toMatchObject({ updated: 0, skipped: 1, failed: 0 });
    expect(await snapshot()).toEqual(before);

    const edited = records(csv);
    edited[2047]['Variant Price'] = '12.50';
    expect((await load(file(edited))).summary).toMatchObject({ updated: 1, failed: 0 });
    const after = (await product('big'))!;
    expect(after.variants.filter((v) => v.priceCents === 1250)).toHaveLength(1);
    expect(after.variants.map((v) => v.id)).toEqual(made.variants.map((v) => v.id));
  }, 120_000);

  it('changes only the listed variants and never deletes or restocks the rest', async () => {
    const tee = (await product('tee'))!;
    const report = await load(file([{ 'Variant SKU': 'tee-M', 'Variant Price': 18, 'Variant Inventory Qty': 99 }]));
    expect(report.summary).toMatchObject({ updated: 1, failed: 0, variants_left_unchanged: 1 });
    expect(report.results[0].message).toContain('1 variants not in the file were left unchanged');
    const after = (await product('tee'))!;
    expect(after.variants.map((v) => [v.id, v.priceCents, v.onHand])).toEqual([
      [tee.variants[0].id, 2000, 5], [tee.variants[1].id, 1800, 0]
    ]);
  });

  it('matches by Variant ID, then SKU, then combination, and adds what is new', async () => {
    const tee = (await product('tee'))!;
    const report = await load(file([
      { Handle: 'tee', 'Option1 Name': 'Size', 'Option1 Value': 'Small', 'Variant ID': tee.variants[0].id, 'Variant SKU': 'tee-SM' },
      { Handle: 'tee', 'Option1 Value': 'M', 'Variant SKU': '', 'Variant Price': 19 },
      { Handle: 'tee', 'Option1 Value': 'L', 'Variant SKU': 'tee-L', 'Variant Price': 25 }
    ]));
    expect(report.summary).toMatchObject({ updated: 1, failed: 0 });
    const after = (await product('tee'))!;
    expect(after.options[0].values.map((v) => v.value)).toEqual(['Small', 'M', 'L']);
    expect(after.variants.map((v) => [v.title, v.sku, v.priceCents])).toEqual([
      ['Small', 'tee-SM', 2000], ['M', 'tee-M', 1900], ['L', 'tee-L', 2500]
    ]);
    expect(after.variants[0]).toMatchObject({ id: tee.variants[0].id, onHand: 5 });
  });

  it('writes nothing for a bad group, names the rows, and carries on with the others', async () => {
    const before = (await product('tee'))!;
    const report = await load(file([
      { Handle: 'tee', Title: 'Renamed', 'Option1 Name': 'Size', 'Option1 Value': 'M', 'Variant Price': 1 },
      { Handle: 'tee', 'Option1 Value': 'L', 'Variant Price': 'TBC' },
      ...shirt('dupe', {}).map((row) => ({ ...row, 'Option1 Value': 'S' })),
      ...shirt('taken').map((row, at) => (at === 1 ? { ...row, 'Variant SKU': 'tee-M' } : row)),
      { Handle: 'fine', Title: 'Fine', 'Variant SKU': 'fine-1', 'Variant Price': 5 }
    ]));
    expect(report.summary).toMatchObject({ created: 1, updated: 0, failed: 3 });
    const messages = report.results.filter((r) => r.action === 'error').map((r) => r.message).join(' | ');
    expect(messages).toContain('Row 3: "TBC" is not a number');
    expect(messages).toMatch(/Row 5: S is listed twice/);
    expect(messages).toContain('SKU tee-M already belongs to another product');
    expect(await product('dupe')).toBeNull();
    expect(await product('taken')).toBeNull();
    expect((await product('fine'))!.variants).toHaveLength(1);
    const after = (await product('tee'))!;
    expect(after.version).toBe(before.version);
    expect(after.row.name).toBe(before.row.name);
  });

  it('follows a renamed handle only when every row is that product’s', async () => {
    await load(file(shirt('before')));
    const made = (await product('before'))!;
    const renamed = records(await dump([made.row.id])).map((row) => ({ ...row, Handle: 'after' }));
    expect((await load(file(renamed))).summary).toMatchObject({ updated: 1, failed: 0 });
    expect((await product('after'))!.row.id).toBe(made.row.id);
    expect(await product('before')).toBeNull();
  });

  it('will not guess which new variant holds existing stock', async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO products (store_id, sku, name, slug, base_price) VALUES ($1, 'mug', 'Mug', 'mug', 9) RETURNING id`,
      [storeId]);
    const original = (await readProductVariants(storeId, rows[0].id))!.variants[0];
    await stockUp(rows[0].id, original.id, 3);

    const colours = (first: string) => file([
      { Handle: 'mug', 'Option1 Name': 'Colour', 'Option1 Value': 'Red', 'Variant SKU': 'mug-red', 'Variant Price': 9 },
      { Handle: 'mug', 'Option1 Value': 'Blue', 'Variant SKU': first, 'Variant Price': 9 }
    ]);
    const refused = await load(colours('mug-blue'));
    expect(refused.results[0].message).toContain('3 units as SKU mug');
    expect((await product('mug'))!.variants).toHaveLength(1);

    expect((await load(colours('mug'))).summary).toMatchObject({ updated: 1, failed: 0 });
    expect((await product('mug'))!.variants.find((v) => v.sku === 'mug')).toMatchObject({
      id: original.id, title: 'Blue', onHand: 3
    });
  });

  it('keeps one-row files working, and matches a renamed SKU by its Variant ID', async () => {
    expect((await load('Variant SKU,Title,Variant Price\nold-1,Old,12.00')).summary).toMatchObject({ created: 1 });
    expect((await load('Variant SKU,Variant Price\nold-1,14')).summary).toMatchObject({ updated: 1 });
    expect((await load('Variant SKU,Variant Price\nold-1,14')).summary).toMatchObject({ updated: 0, skipped: 1 });
    const { rows } = await db.query<{ id: string }>(
      `SELECT v.id FROM product_variants v WHERE v.store_id = $1 AND v.sku = 'old-1'`, [storeId]);
    expect((await load(`Variant ID,Variant SKU,Title\n${rows[0].id},new-1,Old`)).summary).toMatchObject({ created: 0, updated: 1 });
    const after = await db.query('SELECT sku FROM product_variants WHERE id = $1 AND store_id = $2', [rows[0].id, storeId]);
    expect(after.rows).toEqual([{ sku: 'new-1' }]);
  });

  it('reads a Shopify single-variant file as a product without options', async () => {
    const csv = 'Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price\nsolo,Solo,Title,Default Title,solo-1,4';
    expect((await load(csv)).summary).toMatchObject({ created: 1, failed: 0 });
    expect((await product('solo'))!.options).toEqual([]);
  });

  it('refuses a variant image that is no longer stored', async () => {
    const report = await load(file(shirt('pic', { 'Variant Image': `/api/media/${randomUUID()}` })));
    expect(report.results[0].message).toContain('no longer stored');
    expect(await product('pic')).toBeNull();
  });

  it('cannot reach another shop’s products or variants', async () => {
    const mine = await snapshot();
    const tee = (await product('tee'))!;
    signIn(otherStoreId);
    expect(records(await dump())).toHaveLength(0);
    const report = await load(file(shirt('tee', { 'Variant ID': tee.variants[0].id })));
    expect(report.summary).toMatchObject({ created: 1, failed: 0 });
    expect((await product('tee', otherStoreId))!.variants.map((v) => v.id)).not.toContain(tee.variants[0].id);
    signIn(storeId);
    expect(await snapshot()).toEqual(mine);
  });
});
