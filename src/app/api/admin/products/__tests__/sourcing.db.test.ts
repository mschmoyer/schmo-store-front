/**
 * @jest-environment node
 */

/** Sourcing links through the real routes and a real Postgres, from saving one to finding it on an order. */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';

import { GET as orderGet } from '@/app/api/admin/orders/[id]/route';
import { GET, PUT } from '@/app/api/admin/products/[productId]/route';
import { PUT as variantsPut } from '@/app/api/admin/products/[productId]/variants/route';
import { POST as create } from '@/app/api/admin/products/route';
import { DELETE as supplierDelete } from '@/app/api/admin/suppliers/[id]/route';
import { GET as publicGet } from '@/app/api/stores/[storeId]/products/[productId]/route';
import { requireAuth } from '@/lib/auth/session';
import { readProductVariants } from '@/lib/catalog/variants.db';
import { db } from '@/lib/database/connection';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const otherStoreId = randomUUID();
const LINK = 'https://printify.com/app/products/123';
const XL = 'https://printify.com/app/products/xl';

const auth = requireAuth as unknown as ReturnType<typeof jest.fn>;
const signIn = (store: string) => auth.mockResolvedValue({ storeId: store, userId: ownerId });
const request = (method: string, body?: unknown) =>
  new NextRequest('http://test/api', { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const context = (productId: string) => ({ params: Promise.resolve({ productId }) });
const byId = (id: string) => ({ params: Promise.resolve({ id }) });

async function insert(sql: string, values: unknown[]): Promise<string> {
  return (await db.query<{ id: string }>(`${sql} RETURNING id`, values)).rows[0].id;
}

const product = (store = storeId) =>
  insert(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active)
     VALUES ($1, $2, 'Tee', $2, 20, 3, TRUE, TRUE)`,
    [store, `S-${randomUUID()}`]
  );

const supplier = (store = storeId) =>
  insert('INSERT INTO suppliers (store_id, name) VALUES ($1, $2)', [store, `Printify ${randomUUID()}`]);

const draft = (options: string[], over: Record<string, unknown> = {}) => ({
  options, sku: `V-${randomUUID()}`, barcode: null, priceCents: 2500, salePriceCents: null,
  costCents: 900, weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true,
  allowBackorder: false, imageMediaId: null, isActive: true, ...over,
});

const read = async (id: string) => (await readProductVariants(storeId, id))!;

/** A product in M and XL, where XL has the given link. */
async function sized(link: string | null): Promise<string> {
  const id = await product();
  const before = await read(id);
  const response = await variantsPut(
    request('PUT', {
      version: before.version,
      options: [{ name: 'Size', values: ['M', 'XL'].map((value) => ({ value, swatch: null })) }],
      variants: [draft(['M'], { id: before.variants[0].id }), draft(['XL'], { sourcingUrl: link })],
    }),
    context(id)
  );
  expect(response.status).toBe(200);
  return id;
}

async function order(lines: { productId: string; variantId: string | null }[]): Promise<string> {
  const id = await insert(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
       shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
       shipping_postal_code, billing_first_name, billing_last_name, billing_address_line1, billing_city,
       billing_state, billing_postal_code, subtotal, total_amount, payment_method, payment_status, status)
     VALUES ($1, $2, 'shopper@example.test', 'Ada', 'L', 'Ada', 'L', '1 Way', 'Austin', 'TX', '78701',
       'Ada', 'L', '1 Way', 'Austin', 'TX', '78701', 40, 40, 'card', 'paid', 'processing')`,
    [storeId, `S-${randomUUID().slice(0, 12)}`]
  );
  for (const { productId, variantId } of lines) {
    await insert(
      `INSERT INTO order_items (store_id, order_id, product_id, variant_id, product_sku, product_name,
         unit_price, quantity, total_price) VALUES ($1, $2, $3, $4, 'TEE', 'Tee', 20, 1, 20)`,
      [storeId, id, productId, variantId]
    );
  }
  return id;
}

interface Line {
  productId: string;
  sourcing: { url: string | null; source: string | null; supplierName: string | null; variantRemoved: boolean };
}

async function lines(orderId: string): Promise<Line[]> {
  const body = await (await orderGet(request('GET'), byId(orderId))).json();
  return body.data.items as Line[];
}

const stored = async (id: string) =>
  (await db.query<{ sourcing_url: string | null; supplier_id: string | null; store_id: string }>(
    'SELECT sourcing_url, supplier_id, store_id FROM products WHERE id = $1', [id])).rows[0];

(isLocal ? describe : describe.skip)('sourcing links', () => {
  beforeAll(async () => {
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name) VALUES ($1, $2, 'x', 'A', 'B')`,
      [ownerId, `${ownerId}@example.test`]
    );
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
         VALUES ($1, $2, 'Sourcing', $3, TRUE, TRUE, TRUE)`,
        [id, ownerId, `sourcing-${id}`]
      );
    }
  });

  beforeEach(() => {
    signIn(storeId);
  });

  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    for (const table of ['orders', 'products', 'suppliers']) {
      await db.query(`DELETE FROM ${table} WHERE store_id = ANY($1::uuid[])`, [stores]);
    }
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  it('saves, returns, edits and clears a product link without touching stock', async () => {
    const id = await product();
    const supplierId = await supplier();
    const movements = async () =>
      (await db.query('SELECT 1 FROM inventory_logs WHERE product_id = $1', [id])).rows.length;
    const before = await movements();

    expect((await PUT(request('PUT', { supplier_id: supplierId, sourcing_url: 'printify.com/app/products/123' }), context(id))).status).toBe(200);
    const body = await (await GET(request('GET'), context(id))).json();
    expect(body.data.product).toMatchObject({ supplier_id: supplierId, sourcing_url: LINK, variant_sourcing: [] });

    expect((await PUT(request('PUT', { sourcing_url: XL }), context(id))).status).toBe(200);
    expect((await stored(id)).sourcing_url).toBe(XL);
    expect((await PUT(request('PUT', { sourcing_url: '' }), context(id))).status).toBe(200);
    expect((await stored(id)).sourcing_url).toBeNull();
    expect(await movements()).toBe(before);
  });

  it.each(['javascript:alert(1)', 'http://printify.com/', 'https://a:b@printify.com/', 7])(
    'refuses %s and keeps what was there',
    async (bad) => {
      const id = await product();
      await PUT(request('PUT', { sourcing_url: LINK }), context(id));
      expect((await PUT(request('PUT', { sourcing_url: bad }), context(id))).status).toBe(400);
      expect((await stored(id)).sourcing_url).toBe(LINK);
    }
  );

  it('is refused by the database too', async () => {
    const id = await product();
    await expect(
      db.query(`UPDATE products SET sourcing_url = 'javascript:alert(1)' WHERE id = $1`, [id])
    ).rejects.toThrow(/products_sourcing_url_check/);
  });

  it('keeps stores apart', async () => {
    const id = await product();
    await PUT(request('PUT', { sourcing_url: LINK }), context(id));
    const orderId = await order([{ productId: id, variantId: null }]);
    const foreign = await supplier(otherStoreId);

    expect((await PUT(request('PUT', { supplier_id: foreign }), context(id))).status).toBe(400);
    expect((await stored(id)).supplier_id).toBeNull();

    signIn(otherStoreId);
    expect((await GET(request('GET'), context(id))).status).toBe(404);
    expect((await PUT(request('PUT', { sourcing_url: XL }), context(id))).status).toBe(404);
    expect((await orderGet(request('GET'), byId(orderId))).status).toBe(404);
    expect((await stored(id)).sourcing_url).toBe(LINK);
  });

  it('needs a signed-in merchant', async () => {
    const id = await product();
    auth.mockRejectedValue(new Error('Authentication required'));
    expect((await PUT(request('PUT', { sourcing_url: LINK }), context(id))).status).toBe(401);
    expect((await stored(id)).sourcing_url).toBeNull();
  });

  it('gives an order line its variant link, else the product link, and survives a removed variant', async () => {
    const id = await sized(XL);
    const supplierId = await supplier();
    await PUT(request('PUT', { sourcing_url: LINK, supplier_id: supplierId }), context(id));
    const [m, xl] = (await read(id)).variants;
    const orderId = await order([
      { productId: id, variantId: m.id }, { productId: id, variantId: xl.id },
      { productId: id, variantId: null }, { productId: id, variantId: randomUUID() },
    ]);
    const found = (await lines(orderId)).map((line) => line.sourcing);
    const name = expect.stringMatching(/^Printify/);
    expect(found).toHaveLength(4);
    expect(found).toEqual(expect.arrayContaining([
      { url: LINK, source: 'product', supplierName: name, variantRemoved: false },
      { url: XL, source: 'variant', supplierName: name, variantRemoved: false },
      { url: LINK, source: 'product', supplierName: name, variantRemoved: true },
    ]));

    const got = await (await GET(request('GET'), context(id))).json();
    expect(got.data.product.variant_sourcing).toEqual([{ id: xl.id, title: 'XL', sourcing_url: XL }]);
  });

  it('says so when a line has no link', async () => {
    const orderId = await order([{ productId: await product(), variantId: null }]);
    expect((await lines(orderId))[0].sourcing).toEqual({
      url: null, source: null, supplierName: null, variantRemoved: false,
    });
  });

  it('keeps a variant link that a save leaves out, and refuses a bad one', async () => {
    const id = await sized(XL);
    const save = async (over: Record<string, unknown>) => {
      const now = await read(id);
      return variantsPut(
        request('PUT', {
          version: now.version,
          options: now.options.map((o) => ({ id: o.id, name: o.name, values: o.values })),
          variants: now.variants.map((v) =>
            draft(v.options, { id: v.id, sku: v.sku, ...(v.options[0] === 'XL' ? over : {}) })
          ),
        }),
        context(id)
      );
    };
    expect((await save({})).status).toBe(200);
    expect((await read(id)).variants[1].sourcingUrl).toBe(XL);
    expect((await save({ sourcingUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await read(id)).variants[1].sourcingUrl).toBe(XL);
    expect((await save({ sourcingUrl: null })).status).toBe(200);
    expect((await read(id)).variants[1].sourcingUrl).toBeNull();
  });

  it('moves the surviving variant link to the product when options are removed', async () => {
    const id = await sized(XL);
    await PUT(request('PUT', { sourcing_url: LINK }), context(id));
    const now = await read(id);
    const response = await variantsPut(
      request('PUT', {
        version: now.version, options: [], confirmRemoval: true,
        variants: [draft([], { id: now.variants[1].id })],
      }),
      context(id)
    );
    expect(response.status).toBe(200);
    expect((await stored(id)).sourcing_url).toBe(XL);
    expect((await read(id)).variants[0].sourcingUrl).toBeNull();
  });

  it('is copied by a duplicate, and checked when a product is created', async () => {
    const body = { name: 'Copy', sku: `C-${randomUUID()}`, base_price: 5, sourcing_url: LINK };
    const made = await create(request('POST', body));
    expect(made.status).toBeLessThan(300);
    const { rows } = await db.query<{ sourcing_url: string }>(
      'SELECT sourcing_url FROM products WHERE store_id = $1 AND sku = $2', [storeId, body.sku]);
    expect(rows).toEqual([{ sourcing_url: LINK }]);
    const bad = await create(request('POST', { ...body, sku: `C-${randomUUID()}`, sourcing_url: 'http://a.com' }));
    expect(bad.status).toBe(400);
  });

  it('deletes a supplier its products still name, keeping their links', async () => {
    const id = await product();
    const supplierId = await supplier();
    await PUT(request('PUT', { supplier_id: supplierId, sourcing_url: LINK }), context(id));
    expect((await supplierDelete(request('DELETE'), byId(supplierId))).status).toBe(200);
    expect(await stored(id)).toEqual({ supplier_id: null, sourcing_url: LINK, store_id: storeId });
  });

  it('never reaches the storefront', async () => {
    const id = await sized(XL);
    await PUT(request('PUT', { sourcing_url: LINK }), context(id));
    const response = await publicGet(request('GET'), { params: Promise.resolve({ storeId, productId: id }) });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toMatch(/printify|sourcing/i);
  });
});
