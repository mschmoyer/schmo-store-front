/**
 * @jest-environment node
 */

/**
 * The product routes on a product with options, against a real Postgres: what a save may write, what
 * a bulk action skips, and what a delete refuses while a shopper is paying.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';

import { PUT as variantsPut } from '@/app/api/admin/products/[productId]/variants/route';
import { DELETE, GET, PUT } from '@/app/api/admin/products/[productId]/route';
import { GET as list } from '@/app/api/admin/products/route';
import { POST as bulk } from '@/app/api/admin/products/bulk/route';
import { requireAuth } from '@/lib/auth/session';
import { readProductVariants } from '@/lib/catalog/variants.db';
import { db } from '@/lib/database/connection';

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);
const ownerId = randomUUID();
const storeId = randomUUID();

const context = (productId: string) => ({ params: Promise.resolve({ productId }) });
const request = (method: string, body?: unknown) =>
  new NextRequest('http://test/api', { method, ...(body ? { body: JSON.stringify(body) } : {}) });

async function product(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory,
                           requires_shipping, is_active)
     VALUES ($1, $2, 'Tee', $3, 20, 3, TRUE, TRUE, TRUE) RETURNING id`,
    [storeId, `S-${randomUUID()}`, randomUUID()]
  );
  return rows[0].id;
}

const draft = (size: string, over: Record<string, unknown> = {}) => ({
  options: [size], sku: `V-${randomUUID()}`, barcode: null, priceCents: 2500, salePriceCents: null,
  costCents: 900, weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true,
  allowBackorder: false, imageMediaId: null, isActive: true, ...over,
});

async function sized(small: Record<string, unknown> = {}, medium: Record<string, unknown> = {}): Promise<string> {
  const id = await product();
  const before = (await readProductVariants(storeId, id))!;
  const response = await variantsPut(
    request('PUT', {
      version: before.version,
      options: [{ name: 'Size', values: ['S', 'M'].map((value) => ({ value, swatch: null })) }],
      variants: [draft('S', { id: before.variants[0].id, ...small }), draft('M', medium)],
    }),
    context(id)
  );
  expect(response.status).toBe(200);
  return id;
}

const row = async (id: string) =>
  (await db.query<Record<string, string | boolean | null>>('SELECT * FROM products WHERE id = $1', [id]))
    .rows[0];

async function hold(productId: string, expires: string, released = false): Promise<void> {
  const variants = (await readProductVariants(storeId, productId))!.variants;
  await db.query(
    `INSERT INTO checkout_reservations
       (store_id, hold_id, product_id, variant_id, quantity, expires_at, released_at, outcome)
     VALUES ($1, $2, $3, $4, 1, NOW() + $5::interval, $6, $7)`,
    [storeId, randomUUID(), productId, variants[variants.length - 1].id, expires,
      released ? new Date() : null, released ? 'cancelled' : null]
  );
}

(isLocal ? describe : describe.skip)('product routes and variants', () => {
  beforeAll(async () => {
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name)
       VALUES ($1, $2, 'x', 'A', 'B')`,
      [ownerId, `${ownerId}@example.test`]
    );
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo)
       VALUES ($1, $2, 'Routes', $3, TRUE)`,
      [storeId, ownerId, `routes-${storeId}`]
    );
  });

  beforeEach(() => {
    (requireAuth as unknown as ReturnType<typeof jest.fn>).mockResolvedValue({ storeId, userId: ownerId });
  });

  afterAll(async () => {
    await db.query('DELETE FROM products WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  it('saves other fields and leaves the variant summary and stock alone', async () => {
    const id = await sized();
    const before = await row(id);
    const response = await PUT(
      request('PUT', {
        name: 'Renamed', sku: 'NOPE', barcode: 'NOPE', base_price: 1, sale_price: null,
        cost_price: null, weight: 99, allow_backorder: true, track_inventory: false,
        stock_quantity: 500, is_active: true,
      }),
      context(id)
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.applied).toEqual(expect.arrayContaining(['name', 'status']));
    expect(body.data.applied).not.toContain('base_price');
    expect(body.data.locked).not.toEqual(expect.arrayContaining(['sku']));
    expect(body.data.locked).not.toContain('base_price');
    const after = await row(id);
    expect(after.name).toBe('Renamed');
    for (const column of ['sku', 'barcode', 'base_price', 'cost_price', 'weight', 'allow_backorder', 'stock_quantity']) {
      expect(after[column]).toEqual(before[column]);
    }
    const got = await (await GET(request('GET'), context(id))).json();
    expect(got.data.product.has_options).toBe(true);
  });

  it('does not report success when only per-variant fields were sent', async () => {
    const id = await sized();
    const response = await PUT(request('PUT', { base_price: 1 }), context(id));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/set per variant/);
  });

  it('still writes price on a product without options', async () => {
    const id = await product();
    expect((await PUT(request('PUT', { base_price: 31 }), context(id))).status).toBe(200);
    expect(Number((await row(id)).base_price)).toBe(31);
  });

  it('saves and publishes a product with a free variant, but not one with nothing priced', async () => {
    const save = async (id: string, status: string) =>
      (await PUT(request('PUT', { name: 'Renamed', status }), context(id))).status;
    const publish = async (id: string) => {
      await bulk(request('POST', { action: 'publish', product_ids: [id] }));
      return (await row(id)).status;
    };

    const partlyFree = await sized({ priceCents: 0 });
    expect(Number((await row(partlyFree)).base_price)).toBe(0);
    expect(await save(partlyFree, 'active')).toBe(200);
    expect(await save(partlyFree, 'draft')).toBe(200);
    expect(await save(partlyFree, 'active')).toBe(200);
    expect(await save(partlyFree, 'draft')).toBe(200);
    expect(await publish(partlyFree)).toBe('active');

    const allFree = await sized({ priceCents: 0 }, { priceCents: 0 });
    expect(await save(allFree, 'active')).toBe(200);
    expect(await save(allFree, 'draft')).toBe(200);
    expect(await save(allFree, 'active')).toBe(400);
    expect(await publish(allFree)).toBe('draft');

    // A later test counts this store's active products.
    await db.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [[partlyFree, allFree]]);
  });

  it('goes back to one editable variant when options are removed', async () => {
    const id = await sized();
    const current = (await readProductVariants(storeId, id))!;
    const first: Partial<(typeof current.variants)[number]> = { ...current.variants[0] };
    delete first.title;
    delete first.imageUrl;
    delete first.onHand;
    delete first.available;
    const response = await variantsPut(
      request('PUT', {
        version: current.version, options: [], confirmRemoval: true,
        variants: [{ ...first, options: [] }],
      }),
      context(id)
    );
    expect(response.status).toBe(200);
    expect((await PUT(request('PUT', { base_price: 44 }), context(id))).status).toBe(200);
    expect((await readProductVariants(storeId, id))!.variants[0].priceCents).toBe(4400);
  });

  it.each(['adjust_price', 'set_sale_price', 'clear_sale_price', 'set_track_inventory'])(
    'bulk %s skips products with options and says so',
    async (action) => {
      const [withOptions, without] = [await sized(), await product()];
      await db.query('UPDATE products SET sale_price = 15 WHERE id = $1', [without]);
      const before = await row(withOptions);
      const value = { adjust_price: 10, set_sale_price: 12, clear_sale_price: null, set_track_inventory: false }[action];
      const response = await bulk(
        request('POST', { action, value, product_ids: [withOptions, without] })
      );
      const { data } = await response.json();
      expect(data.summary).toMatchObject({ requested: 2, updated: 1, skipped: 1 });
      expect(data.results).toContainEqual(
        expect.objectContaining({ id: withOptions, status: 'skipped', reason: expect.stringMatching(/per variant/) })
      );
      const after = await row(withOptions);
      expect([after.base_price, after.sale_price, after.track_inventory, after.updated_at]).toEqual([
        before.base_price, before.sale_price, before.track_inventory, before.updated_at,
      ]);
    }
  );

  it('counts a product as low when one size has run out, and out only when all have', async () => {
    const id = await sized();
    const [small, medium] = (await readProductVariants(storeId, id))!.variants;
    const stock = async (variantId: string, delta: number) => {
      await db.query(`SELECT post_inventory_movement(p_store_id => $1, p_product_id => $2, p_delta => $3::int,
                             p_reason => 'cycle_count', p_variant_id => $4)`, [storeId, id, delta, variantId]);
    };
    const listed = async (status: string) => {
      const response = await list(new NextRequest(`http://test/api?stock_status=${status}&limit=100`));
      const { data } = await response.json();
      const mine = data.products.find((entry: { id: string }) => entry.id === id);
      return { state: mine?.stock_status, counted: data.pagination.total, tabs: data.statistics };
    };
    await db.query('UPDATE product_variants SET low_stock_threshold = 2 WHERE product_id = $1', [id]);
    await stock(small.id, -3);
    await stock(medium.id, 20);
    const low = await listed('low_stock');
    expect(low.state).toBe('low_stock');
    expect(low.counted).toBe(low.tabs.lowStock);
    expect((await listed('in_stock')).state).toBeUndefined();

    // A hidden size is not for sale, so it says nothing about the product.
    await db.query('UPDATE product_variants SET is_active = FALSE WHERE id = $1', [small.id]);
    expect((await listed('in_stock')).state).toBe('in_stock');
    await db.query('UPDATE product_variants SET is_active = TRUE WHERE id = $1', [small.id]);

    await stock(medium.id, -20);
    const out = await listed('out_of_stock');
    expect(out.state).toBe('out_of_stock');
    expect(out.counted).toBe(out.tabs.outOfStock);
  });

  it('refuses to delete while a variant is held, then deletes once the hold lapses', async () => {
    const id = await sized();
    await hold(id, '30 minutes');
    const refused = await DELETE(request('DELETE'), context(id));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatch(/paying/);
    expect(await row(id)).toBeDefined();

    await db.query("UPDATE checkout_reservations SET expires_at = NOW() - INTERVAL '1 minute' WHERE product_id = $1", [id]);
    await hold((await sized()), '30 minutes');
    expect((await DELETE(request('DELETE'), context(id))).status).toBe(200);
    expect(await row(id)).toBeUndefined();
  });

  it('bulk delete skips a held product and deletes one whose hold was released', async () => {
    const [held, released] = [await sized(), await sized()];
    await hold(held, '30 minutes');
    await hold(released, '30 minutes', true);
    const response = await bulk(request('POST', { action: 'delete', product_ids: [held, released] }));
    const { data } = await response.json();
    expect(data.summary).toMatchObject({ deleted: 1, skipped: 1 });
    expect(await row(held)).toBeDefined();
    expect(await row(released)).toBeUndefined();
  });
});
