/**
 * @jest-environment node
 */

/**
 * Admin stock, purchasing and reporting for a product with variants, against a real Postgres.
 *
 * The routes are called as they are; only the session is replaced.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../../lib/auth/session', () => ({
  requireAuth: jest.fn(async () => globalThis.__inventorySession)
}));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';

import { GET as exportRoute } from '@/app/api/admin/inventory/export/route';
import { GET as listRoute } from '@/app/api/admin/inventory/route';
import { GET as detailRoute, PUT as settingsRoute } from '@/app/api/admin/inventory/[id]/route';
import { POST as adjustRoute } from '@/app/api/admin/inventory/[id]/adjust/route';
import { POST as transferRoute } from '@/app/api/admin/inventory/[id]/transfer/route';
import { POST as holdRoute } from '@/app/api/admin/inventory/[id]/hold/route';
import { POST as bulkRoute } from '@/app/api/admin/inventory/bulk/route';
import { GET as valuationRoute } from '@/app/api/admin/inventory/reports/valuation/route';
import { GET as turnoverRoute } from '@/app/api/admin/inventory/reports/turnover/route';
import { GET as deadStockRoute } from '@/app/api/admin/inventory/reports/dead-stock/route';
import { POST as createPoRoute } from '@/app/api/admin/purchase-orders/route';
import { PUT as updatePoRoute } from '@/app/api/admin/purchase-orders/[id]/route';
import { POST as receiveRoute } from '@/app/api/admin/purchase-orders/[id]/receive/route';
import { GET as recommendationsRoute } from '@/app/api/admin/purchase-orders/recommendations/route';
import { GET as dashboardRoute } from '@/app/api/admin/dashboard/route';
import { GET as publicProductRoute } from '@/app/api/stores/[storeId]/products/[productId]/route';
import { db } from '@/lib/database/connection';
import { inventoryService } from '@/lib/services/inventoryService';

import { saveVariantsSchema } from '../../../../../lib/catalog/variant-schema';
import { allCombinations } from '../../../../../lib/catalog/variants';
import { readProductVariants, saveProductVariants } from '../../../../../lib/catalog/variants.db';

declare global {
  var __inventorySession: { userId: string; storeId: string };
}

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);
const ownerId = randomUUID();
const storeId = randomUUID();
const otherStoreId = randomUUID();

/** Insert a plain product. */
async function product(stock = 0, store = storeId): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, cost_price, stock_quantity,
                           track_inventory, is_active)
     VALUES ($1, $2, 'Shirt', $3, 20, 5, $4, TRUE, TRUE) RETURNING id`,
    [store, `S-${randomUUID()}`, randomUUID(), stock]
  );
  return rows[0].id;
}

/** A shirt in L and XL costing $5 and $9, with the given stock. */
async function shirt(stock: [number, number], store = storeId) {
  const productId = await product(0, store);
  const before = (await readProductVariants(store, productId))!;
  const options = [{ name: 'Size', values: ['L', 'XL'].map((value) => ({ value, swatch: null })) }];
  const saved = await saveProductVariants(store, productId, saveVariantsSchema.parse({
    version: before.version,
    options,
    variants: allCombinations(options).map((combination, at) => ({
      ...(at === 0 ? { id: before.variants[0].id } : {}),
      options: combination, sku: `V-${randomUUID()}`, barcode: null,
      priceCents: 2000 + at * 500, salePriceCents: null, costCents: 500 + at * 400,
      weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true,
      allowBackorder: false, imageMediaId: null, isActive: true,
      stock: { from: 0, to: stock[at] }
    }))
  }), null);
  return { productId, l: saved.variants[0], xl: saved.variants[1] };
}

/** Units on hand for a variant. */
async function onHand(variantId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    'SELECT COALESCE(SUM(on_hand), 0)::int AS n FROM inventory_levels WHERE variant_id = $1',
    [variantId]
  );
  return rows[0].n;
}

/** A JSON request. */
const request = (path: string, body?: unknown, method = 'POST') =>
  new NextRequest(`http://shop.test${path}`, body === undefined
    ? undefined
    : { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Call a route and return its status and body. */
async function call(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, body: await result.json() };
}

/** Act as one of the two stores. */
function signIn(store: string): void {
  globalThis.__inventorySession = { userId: ownerId, storeId: store };
}

(isLocal ? describe : describe.skip)('admin inventory per variant', () => {
  beforeAll(async () => {
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `inventory-${ownerId}@example.test`, 'I']);
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
         VALUES ($1, $2, 'Inventory', $3, TRUE, TRUE, TRUE)`, [id, ownerId, `inventory-${id}`]);
    }
  });

  beforeEach(() => signIn(storeId));

  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    await db.query('DELETE FROM purchase_orders WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM orders WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  });

  it('lists one row per variant without multiplying stock', async () => {
    const { productId, l, xl } = await shirt([3, 4]);
    const { body } = await call(listRoute(request('/api/admin/inventory?limit=250')));
    const rows = body.data.items.filter((row: { product_id: string }) => row.product_id === productId);
    expect(rows.map((row: { variant_id: string; on_hand: number; unit_cost: number }) =>
      [row.variant_id, row.on_hand, row.unit_cost])).toEqual([[l.id, 3, 5], [xl.id, 4, 9]]);
    expect(rows[1].options).toEqual([{ name: 'Size', value: 'XL' }]);
  });

  it('narrows the list and the CSV to active products, or to the rest', async () => {
    const [active, draft] = [await shirt([1, 1]), await shirt([1, 1])];
    await db.query("UPDATE products SET status = 'draft' WHERE id = $1", [draft.productId]);
    const [on, off] = [[active.l.sku, active.xl.sku], [draft.l.sku, draft.xl.sku]];

    for (const [query, expected] of [
      ['is_active=true', on], ['is_active=false', off], ['', [...on, ...off]], ['is_active=x', [...on, ...off]]
    ] as const) {
      const { body } = await call(listRoute(request(`/api/admin/inventory?limit=250&${query}`)));
      const listed = body.data.items.map((row: { sku: string }) => row.sku);
      const csv = await (await exportRoute(request(`/api/admin/inventory/export?${query}`))).text();
      for (const sku of [...on, ...off]) {
        const wanted = (expected as readonly string[]).includes(sku);
        expect([query, sku, listed.includes(sku), csv.includes(sku)]).toEqual([query, sku, wanted, wanted]);
      }
    }
  });

  it('adjusts the named variant only, and refuses to guess', async () => {
    const { productId, l, xl } = await shirt([3, 4]);
    const path = `/api/admin/inventory/${productId}/adjust`;

    const unnamed = await call(adjustRoute(request(path, { reason: 'correction', delta: 1 }), params(productId)));
    expect(unnamed.status).toBe(409);

    const named = await call(adjustRoute(
      request(path, { reason: 'correction', delta: 2, variant_id: xl.id }), params(productId)));
    expect(named.status).toBe(200);
    expect([await onHand(l.id), await onHand(xl.id)]).toEqual([3, 6]);

    const counted = await call(adjustRoute(
      request(path, { reason: 'cycle_count', counted: 1, variant_id: l.id }), params(productId)));
    expect(counted.status).toBe(200);
    expect([await onHand(l.id), await onHand(xl.id)]).toEqual([1, 6]);
  });

  it('transfers and holds one variant', async () => {
    const { productId, l, xl } = await shirt([5, 5]);
    const home = await db.query<{ id: string }>(
      'SELECT id FROM inventory_locations WHERE store_id = $1 AND is_default', [storeId]);
    const back = await db.query<{ id: string }>(
      `INSERT INTO inventory_locations (store_id, code, name) VALUES ($1, $2, 'Back room') RETURNING id`,
      [storeId, `B-${randomUUID().slice(0, 8)}`]);

    const moved = await call(transferRoute(request(`/api/admin/inventory/${productId}/transfer`, {
      variant_id: xl.id, from_location_id: home.rows[0].id, to_location_id: back.rows[0].id, quantity: 2
    }), params(productId)));
    expect(moved.status).toBe(200);

    const held = await call(holdRoute(request(`/api/admin/inventory/${productId}/hold`, {
      variant_id: xl.id, quantity: 1, reason: 'sample', location_id: back.rows[0].id
    }), params(productId)));
    expect(held.status).toBe(200);

    const detail = await call(detailRoute(
      request(`/api/admin/inventory/${productId}?variant_id=${xl.id}`), params(productId)));
    const atBack = detail.body.data.locations.find(
      (row: { location_id: string }) => row.location_id === back.rows[0].id);
    expect(Number(atBack.on_hand)).toBe(2);
    expect([await onHand(l.id), await onHand(xl.id)]).toEqual([5, 5]);
    const available = await db.query<{ available: number }>(
      'SELECT available FROM variant_stock WHERE variant_id = $1', [xl.id]);
    expect(available.rows[0].available).toBe(4);
  });

  it('writes reorder settings to the variant, one at a time or in bulk', async () => {
    const { productId, l, xl } = await shirt([1, 1]);
    const saved = await call(settingsRoute(
      request(`/api/admin/inventory/${productId}`, { variant_id: xl.id, unit_cost: 11, reorder_point: 7 }, 'PUT'),
      params(productId)));
    expect(saved.status).toBe(200);

    const bulk = await call(bulkRoute(request('/api/admin/inventory/bulk', {
      items: [{ product_id: productId, variant_id: l.id }], low_stock_threshold: 2
    })));
    expect(bulk.body.data.updated).toBe(1);

    const { rows } = await db.query(
      `SELECT cost_price, reorder_point, low_stock_threshold FROM product_variants
        WHERE product_id = $1 ORDER BY position`, [productId]);
    expect(rows[0]).toMatchObject({ cost_price: '5.00', low_stock_threshold: 2 });
    expect(rows[1]).toMatchObject({ cost_price: '11.00', reorder_point: 7 });
  });

  it('keeps single-variant products working without a variant id', async () => {
    const productId = await product(2);
    const result = await call(adjustRoute(
      request(`/api/admin/inventory/${productId}/adjust`, { reason: 'correction', delta: 3 }),
      params(productId)));
    expect(result.status).toBe(200);
    const stock = await db.query<{ stock_quantity: number }>(
      'SELECT stock_quantity FROM products WHERE id = $1', [productId]);
    expect(stock.rows[0].stock_quantity).toBe(5);
  });

  it('refuses another store\'s product, and another product\'s variant', async () => {
    const mine = await shirt([1, 1]);
    const theirs = await shirt([1, 1], otherStoreId);
    const adjust = (productId: string, variantId: string) =>
      call(adjustRoute(request(`/api/admin/inventory/${productId}/adjust`,
        { reason: 'correction', delta: 5, variant_id: variantId }), params(productId)));

    expect((await adjust(theirs.productId, theirs.l.id)).status).toBe(404);
    expect((await adjust(mine.productId, theirs.l.id)).status).toBe(404);
    expect((await call(bulkRoute(request('/api/admin/inventory/bulk', {
      items: [{ product_id: theirs.productId, variant_id: theirs.l.id }], reorder_point: 1
    })))).status).toBe(404);
    expect((await call(createPoRoute(request('/api/admin/purchase-orders', {
      supplier_id: randomUUID(), items: [{ product_id: theirs.productId, variant_id: theirs.l.id, quantity: 1, unit_cost: 1 }]
    })))).status).toBeGreaterThanOrEqual(400);
    expect(await onHand(theirs.l.id)).toBe(1);
    expect(await onHand(mine.l.id)).toBe(1);
  });

  it('orders and receives a chosen variant, averaging its cost alone', async () => {
    const { productId, l, xl } = await shirt([0, 2]);
    const supplier = await db.query<{ id: string }>(
      `INSERT INTO suppliers (store_id, name) VALUES ($1, 'Mill') RETURNING id`, [storeId]);

    const unnamed = await call(createPoRoute(request('/api/admin/purchase-orders', {
      supplier_id: supplier.rows[0].id, items: [{ product_id: productId, quantity: 1, unit_cost: 1 }]
    })));
    expect(unnamed.status).toBe(409);

    const created = await call(createPoRoute(request('/api/admin/purchase-orders', {
      supplier_id: supplier.rows[0].id,
      items: [{ product_id: productId, variant_id: xl.id, quantity: 2, unit_cost: 13 }]
    })));
    expect(created.body.success).toBe(true);
    const orderId = created.body.data.purchase_order.id;
    const line = await db.query<{ id: string; variant_id: string; product_sku: string; product_name: string }>(
      'SELECT id, variant_id, product_sku, product_name FROM purchase_order_items WHERE purchase_order_id = $1',
      [orderId]);
    expect(line.rows[0]).toMatchObject({ variant_id: xl.id, product_sku: xl.sku });
    expect(line.rows[0].product_name).toContain('XL');
    await db.query(`UPDATE purchase_orders SET status = 'approved' WHERE id = $1 AND store_id = $2`,
      [orderId, storeId]);

    const received = await call(receiveRoute(request(`/api/admin/purchase-orders/${orderId}/receive`, {
      items: [{ purchase_order_item_id: line.rows[0].id, quantity_received: 2 }]
    }), params(orderId)));
    expect(received.body.success).toBe(true);
    expect([await onHand(l.id), await onHand(xl.id)]).toEqual([0, 4]);

    /* Editing the order's details works, and its lines can no longer be replaced. */
    const edit = (body: unknown) => call(updatePoRoute(
      request(`/api/admin/purchase-orders/${orderId}`, body, 'PUT'), params(orderId)));
    expect((await edit({ supplier: 'Mill & Co', notes: 'ok' })).status).toBe(200);
    expect((await edit({ items: [{ product_id: productId, variant_id: l.id, quantity: 1, unit_cost: 1 }] })).status)
      .toBe(409);

    const costs = await db.query<{ cost_price: string }>(
      'SELECT cost_price FROM product_variants WHERE product_id = $1 ORDER BY position', [productId]);
    expect(costs.rows.map((row) => row.cost_price)).toEqual(['5.00', '11.00']);
  });

  it('totals reports and the daily snapshot from each variant\'s own cost', async () => {
    const store = randomUUID();
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_demo)
       VALUES ($1, $2, 'Report', $3, TRUE, TRUE)`, [store, ownerId, `inventory-${store}`]);
    signIn(store);
    const { productId, xl } = await shirt([3, 4], store);

    const valuation = await call(valuationRoute(request('/api/admin/inventory/reports/valuation')));
    expect(valuation.status).toBe(200);
    expect(JSON.stringify(valuation.body)).toContain('Size: XL');
    const current = valuation.body.data.current_value ?? valuation.body.data.summary;
    expect(Number(current.total_cost_value)).toBe(3 * 5 + 4 * 9);
    expect(Number(current.total_retail_value)).toBe(3 * 20 + 4 * 25);

    /* Old enough to count as dead: a catalogue created today never does. */
    await db.query(
      `UPDATE products SET created_at = NOW() - INTERVAL '200 days' WHERE id = $1 AND store_id = $2`,
      [productId, store]);
    for (const route of [turnoverRoute, deadStockRoute]) {
      const report = await call(route(request('/api/admin/inventory/reports/x')));
      expect(report.status).toBe(200);
      expect(JSON.stringify(report.body)).toContain(xl.id);
    }

    await db.query('SELECT create_inventory_snapshot($1)', [store]);
    const snapshot = await db.query(
      `SELECT total_products, total_quantity, total_cost_value, total_retail_value, in_stock_count,
              low_stock_count, jsonb_array_length(top_products_by_value) AS top
         FROM inventory_snapshots WHERE store_id = $1`, [store]);
    expect(snapshot.rows[0]).toMatchObject({
      total_products: 1, total_quantity: 7, total_cost_value: '51.00', total_retail_value: '160.00', top: 2
    });

    const summary = await inventoryService.getInventorySummary(store);
    expect(summary).toMatchObject({ total_products: 2, total_inventory_value: 160 });

    const recommendations = await call(recommendationsRoute(
      request('/api/admin/purchase-orders/recommendations')));
    expect(recommendations.status).toBe(200);

    const dashboard = await call(dashboardRoute(request('/api/admin/dashboard')));
    expect(dashboard.status).toBe(200);

    await db.query('DELETE FROM products WHERE id = $1 AND store_id = $2', [productId, store]);
    await db.query('DELETE FROM stores WHERE id = $1', [store]);
  });

  it('gives the public product API the variants and their total', async () => {
    const { productId } = await shirt([3, 4]);
    const { body } = await call(publicProductRoute(
      request(`/api/stores/${storeId}/products/${productId}`),
      { params: Promise.resolve({ storeId, productId }) }));
    const found = body.product ?? body.data?.product ?? body;
    expect(found).toMatchObject({ has_options: true, inventory_level: 7 });
    expect(found.variants).toHaveLength(2);
  });
});
