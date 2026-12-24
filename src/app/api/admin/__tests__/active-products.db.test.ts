/**
 * @jest-environment node
 */

/**
 * What the admin shows by default when a store has products shoppers can no longer buy: the real
 * routes, against a real Postgres.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';

import { GET as dashboardRoute } from '@/app/api/admin/dashboard/route';
import { GET as exportRoute } from '@/app/api/admin/inventory/export/route';
import { GET as inventoryRoute } from '@/app/api/admin/inventory/route';
import { GET as ordersRoute } from '@/app/api/admin/orders/route';
import { GET as productsRoute } from '@/app/api/admin/products/route';
import { CATALOG_VIEWS, type CatalogViewKey } from '@/components/admin/catalog/useCatalogParams';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const ACTIVE = `ACTIVE-${randomUUID()}`;
const DRAFT = `DRAFT-${randomUUID()}`;

/** Call a route and return the `data` it answered with. */
async function read(route: (request: NextRequest) => Promise<Response>, query = '') {
  const response = await route(new NextRequest(`http://test/api${query}`));
  expect(response.status).toBe(200);
  return (await response.json()).data;
}

/** A product with nothing in stock, no cost and no picture, so it lands in every problem view. */
async function product(sku: string, active: boolean): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active)
     VALUES ($1, $2, $2, $2, 20, 0, TRUE, $3) RETURNING id`,
    [storeId, sku, active]
  );
  return rows[0].id;
}

/** An order of one unit of each product, placed some days ago. */
async function order(number: string, total: number, daysAgo: number, products: string[]): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
       shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
       shipping_postal_code, billing_first_name, billing_last_name, billing_address_line1, billing_city,
       billing_state, billing_postal_code, subtotal, total_amount, payment_method, payment_status, status,
       created_at)
     VALUES ($1, $2, 'shopper@example.test', 'Ada', 'L', 'Ada', 'L', '1 Way', 'Austin', 'TX', '78701',
       'Ada', 'L', '1 Way', 'Austin', 'TX', '78701', $3, $3, 'card', 'paid', 'processing',
       LOCALTIMESTAMP - make_interval(days => $4)) RETURNING id`,
    [storeId, number, total, daysAgo]
  );
  for (const id of products) {
    await db.query(
      `INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name, unit_price,
         quantity, total_price) VALUES ($1, $2, $3, 'X', 'X', 20, 1, 20)`,
      [storeId, rows[0].id, id]
    );
  }
}

(isLocal ? describe : describe.skip)('a store with inactive products', () => {
  beforeAll(async () => {
    (requireAuth as unknown as { mockResolvedValue(value: unknown): void })
      .mockResolvedValue({ storeId, userId: ownerId });
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `active-${ownerId}@example.test`, 'A']);
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_demo)
       VALUES ($1, $2, 'Active', $3, TRUE, TRUE)`, [storeId, ownerId, `active-${storeId}`]);

    const active = await product(ACTIVE, true);
    const draft = await product(DRAFT, false);
    /* Off sale is the only difference: every other fact about the two products is the same. */
    await db.query('UPDATE products SET cost_price = NULL WHERE store_id = $1', [storeId]);

    await order('A-ACTIVE', 10, 30, [active]);
    await order('A-MIXED', 20, 40, [active, draft]);
    await order('A-RECENT', 40, 1, [active]);
    await order('A-INACTIVE', 80, 90, [draft]);
  });

  afterAll(async () => {
    await db.query('DELETE FROM orders WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM products WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  it('leaves orders with only inactive products out of the dashboard warning, and counts them', async () => {
    const { stats } = await read(dashboardRoute);
    expect(stats.orders).toMatchObject({
      unshippedCount: 3, unshippedValue: 70,
      ageingCount: 2, ageingValue: 30, oldestUnshippedDays: 40,
      inactiveUnshippedCount: 1
    });
    /* Taking a product off sale does not undo what it earned. */
    expect(stats.revenue).toMatchObject({ totalRevenue: 150, totalOrders: 4 });
  });

  it('opens the same orders from the dashboard as the dashboard counted', async () => {
    const { stats } = await read(dashboardRoute);
    const narrowed = await read(ordersRoute, '?status=unshipped&products=active');
    const numbers = narrowed.orders.map((o: { orderNumber: string }) => o.orderNumber);
    expect(numbers).toEqual(['A-MIXED', 'A-ACTIVE', 'A-RECENT']);
    expect(narrowed.pagination.total).toBe(stats.orders.unshippedCount);
    expect(narrowed.summary).toMatchObject({
      unshippedCount: 3, ageingCount: 2, ageingValue: 30, oldestUnshippedDays: 40
    });

    /* The orders page on its own is still the whole record. */
    const all = await read(ordersRoute, '?status=unshipped');
    expect(all.pagination.total).toBe(4);
    expect(all.summary).toMatchObject({ unshippedCount: 4, oldestUnshippedDays: 90 });
  });

  it('counts on each catalogue tab exactly the products the tab lists', async () => {
    const badge: Record<CatalogViewKey, string> = {
      active: 'active', draft: 'draft', all: 'total', incomplete: 'incomplete', low_stock: 'lowStock',
      out_of_stock: 'outOfStock', no_cost: 'uncosted', negative_margin: 'negativeMargin'
    };
    const listed: Partial<Record<CatalogViewKey, string[]>> = {};
    for (const view of Object.keys(CATALOG_VIEWS) as CatalogViewKey[]) {
      const data = await read(productsRoute, `?${new URLSearchParams(CATALOG_VIEWS[view].params)}`);
      expect([view, data.pagination.total]).toEqual([view, data.statistics[badge[view]]]);
      listed[view] = data.products.map((p: { sku: string }) => p.sku).sort();
    }
    expect(listed).toMatchObject({
      active: [ACTIVE], draft: [DRAFT], all: [ACTIVE, DRAFT],
      incomplete: [ACTIVE], out_of_stock: [ACTIVE], no_cost: [ACTIVE]
    });
  });

  it('narrows the stock list, its counts and its export to active products', async () => {
    const skus = (data: { items: { sku: string }[] }) => data.items.map((item) => item.sku).sort();

    const active = await read(inventoryRoute, '?is_active=true');
    expect(skus(active)).toEqual([ACTIVE]);
    /* Sold with nothing on the shelf, so oversold rather than out of stock. */
    expect(active.statistics).toMatchObject({ total: 1, oversold: 1, inactive: 1 });

    /* No parameter still means everything: purchase orders pick from this list. */
    const all = await read(inventoryRoute);
    expect(skus(all)).toEqual([ACTIVE, DRAFT]);
    expect(all.statistics).toMatchObject({ total: 2, oversold: 2, inactive: 1 });

    const csv = await (await exportRoute(new NextRequest('http://test/api?is_active=true'))).text();
    expect(csv).toContain(ACTIVE);
    expect(csv).not.toContain(DRAFT);
  });

  it('treats a hidden size of an active product as inactive', async () => {
    await db.query(
      'UPDATE product_variants SET is_active = FALSE WHERE store_id = $1 AND sku = $2', [storeId, ACTIVE]);
    const { items, statistics } = await read(inventoryRoute, '?is_active=true');
    await db.query(
      'UPDATE product_variants SET is_active = TRUE WHERE store_id = $1 AND sku = $2', [storeId, ACTIVE]);
    expect(items).toEqual([]);
    expect(statistics).toMatchObject({ total: 0, inactive: 2 });
  });
});
