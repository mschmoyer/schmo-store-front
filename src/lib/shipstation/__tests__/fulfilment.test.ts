/**
 * @jest-environment node
 */

/**
 * Orders out to ShipStation and tracking back, against a real database and a fake ShipStation that
 * behaves as the live API was observed to on 2026-12-23.
 */

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST as webhook } from '@/app/api/shipstation/webhook/[storeToken]/route';
import { db, getPool } from '@/lib/database/connection';
import { jobQueueService } from '@/lib/services/jobQueueService';
import { NOT_IN_SHIPSTATION_SQL } from '@/lib/services/orders';
import { saveCredentials } from '../credentials';
import { enqueueOrderPush, processOrderPushJob } from '../orderPush';
import { runSyncPage, syncProductsPage, syncShipmentsPage } from '../sync';
import { enqueueAwaitingTracking, enqueueStoreSync } from '../syncOrchestrator';
import {
  WEBHOOK_EVENTS,
  registerStoreWebhook,
  unregisterStoreWebhook,
} from '../webhookRegistration';
import { WEBHOOK_SECRET_HEADER } from '../webhookSecurity';

// The route drains the queue after responding, which needs a real request scope.
jest.mock('../../services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const users: string[] = [];

type Json = Record<string, unknown>;

/** The fake account's contents, and what was asked of it. */
interface Fake {
  shipments: Json[];
  labels: Json[];
  fulfillments: Json[];
  products: Json[];
  hooks: Json[];
  calls: string[];
  /** Statuses for the next creates: `lost` creates the order and then drops the connection. */
  createFaults: Array<number | 'lost'>;
  network: { fetchImpl: typeof fetch; sleepImpl: () => Promise<void> };
}

/** Build a fake ShipStation. */
function fakeShipStation(): Fake {
  const fake: Fake = {
    shipments: [], labels: [], fulfillments: [], products: [], hooks: [], calls: [], createFaults: [],
    network: { fetchImpl: fetch, sleepImpl: async () => undefined },
  };
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  fake.network.fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    fake.calls.push(`${method} ${url.pathname}`);

    if (url.pathname === '/v2/shipments' && method === 'POST') {
      const fault = fake.createFaults.shift();
      if (typeof fault === 'number') return json({ errors: [{ message: 'Upstream trouble' }] }, fault);
      const [sent] = (JSON.parse(String(init?.body)) as { shipments: Json[] }).shipments;
      const shipment = { ...sent, shipment_id: `se-${randomUUID()}`, shipment_status: 'pending', errors: [] };
      fake.shipments.push(shipment);
      if (fault === 'lost') throw new TypeError('fetch failed');
      return json({ has_errors: false, shipments: [shipment] });
    }
    if (url.pathname === '/v2/shipments') {
      const wanted = url.searchParams.get('external_shipment_id');
      return json({ shipments: fake.shipments.filter((row) => row.external_shipment_id === wanted) });
    }
    if (url.pathname.startsWith('/v2/environment/webhooks')) {
      if (method === 'GET') return json(fake.hooks);
      if (method === 'DELETE') {
        fake.hooks = fake.hooks.filter((hook) => !url.pathname.endsWith(`/${hook.webhook_id}`));
        return json(undefined, 204);
      }
      const hook = { ...(JSON.parse(String(init?.body)) as Json), webhook_id: String(fake.hooks.length + 1) };
      fake.hooks.push(hook);
      return json(hook);
    }
    if (url.pathname === '/v2/labels') return json({ labels: fake.labels });
    if (url.pathname === '/v2/fulfillments') return json({ fulfillments: fake.fulfillments });
    if (url.pathname === '/v2/products') return json({ products: fake.products, total: fake.products.length, pages: 1 });
    if (url.pathname === '/v2/warehouses') return json({ warehouses: [] });
    return json({ errors: [{ message: 'Not found' }] }, 404);
  }) as typeof fetch;
  return fake;
}

/** A store connected to ShipStation, with somewhere to ship from. */
async function newStore({ connected = true } = {}): Promise<string> {
  const tag = randomUUID();
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'S', 'S') RETURNING id`,
    [`fulfil-${tag}@example.test`]
  );
  users.push(user.rows[0].id);
  const store = await db.query<{ id: string }>(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Fulfil', $2, true, false) RETURNING id`,
    [user.rows[0].id, `fulfil-${tag}`]
  );
  const storeId = store.rows[0].id;
  if (connected) {
    await saveCredentials({
      storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: true, autoSyncInterval: '1hour',
      configuration: {
        shipFromAddress: {
          name: 'Dock', phone: '555-0100', address_line1: '1 Way', city_locality: 'Austin',
          state_province: 'TX', postal_code: '78701', country_code: 'US',
        },
      },
    });
  }
  return storeId;
}

/** A paid order for two of one product. */
async function newOrder(storeId: string, weight: [number, string] | null = [1.5, 'lb']) {
  const tag = randomUUID().slice(0, 8);
  const product = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, weight, weight_unit)
     VALUES ($1, $2, 'Thing', $3, 10, $4, $5) RETURNING id`,
    [storeId, `SKU-${tag}`, `sku-${tag}`, weight?.[0] ?? null, weight?.[1] ?? 'lb']
  );
  const order = await db.query<{ id: string; order_number: string }>(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
        shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
        shipping_postal_code, shipping_country, shipping_method, subtotal, shipping_amount, total_amount,
        payment_status, status)
     VALUES ($1, $2, 'a@example.test', 'A', 'B', 'A', 'B', '1 St', 'Austin', 'TX', '78701', 'US',
             'overnight', 20, 24.99, 44.99, 'paid', 'processing')
     RETURNING id, order_number`,
    [storeId, `T-${tag}`]
  );
  await db.query(
    `INSERT INTO order_items (order_id, store_id, product_id, product_sku, product_name, unit_price, quantity, total_price)
     VALUES ($1, $2, $3, $4, 'Thing', 10, 2, 20)`,
    [order.rows[0].id, storeId, product.rows[0].id, `SKU-${tag}`]
  );
  return { id: order.rows[0].id, number: order.rows[0].order_number, productId: product.rows[0].id };
}

/** Read an order back. */
async function read(id: string) {
  const { rows } = await db.query<{
    status: string; tracking_number: string | null; tracking_url: string | null; carrier_code: string | null;
    shipped_at: Date | null; fulfillment_sync_status: string; fulfillment_sync_error: string | null;
    shipstation_shipment_id: string | null; not_sent: boolean;
  }>(`SELECT o.*, ${NOT_IN_SHIPSTATION_SQL} AS not_sent FROM orders o WHERE o.id = $1`, [id]);
  return rows[0];
}

/** Count tracking syncs waiting for a store. */
async function queuedTrackingSyncs(storeId: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM job_queue
      WHERE store_id = $1 AND status = 'pending' AND payload::text LIKE '%shipments%'`,
    [storeId]
  );
  return Number(rows[0].n);
}

beforeEach(() => {
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});
afterAll(async () => {
  await db.query('DELETE FROM job_queue WHERE store_id IN (SELECT id FROM stores WHERE owner_id = ANY($1::uuid[]))', [users]);
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
  await getPool().end();
});

describe('sending an order', () => {
  it('sends the parcel weight and the service the shopper paid for', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);

    await expect(processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network)).resolves.toBe(true);

    expect(fake.shipments[0]).toMatchObject({
      external_shipment_id: order.number,
      packages: [{ weight: { value: 48, unit: 'ounce' } }],
      create_sales_order: true,
    });
    expect(String(fake.shipments[0].requested_shipment_service)).toMatch(/overnight/i);
    expect(await read(order.id)).toMatchObject({
      fulfillment_sync_status: 'pushed', fulfillment_sync_error: null, not_sent: false,
    });
  });

  it('still sends an order with an unknown weight, and names the product', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId, null);
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);

    expect(fake.shipments[0]).toMatchObject({ packages: [{ weight: { value: 0 } }] });
    const row = await read(order.id);
    expect(row.fulfillment_sync_status).toBe('pushed');
    expect(row.fulfillment_sync_error).toContain('SKU-');
  });

  it('does not create a second order when ShipStation took the first and the reply was lost', async () => {
    const fake = fakeShipStation();
    fake.createFaults = ['lost'];
    const storeId = await newStore();
    const order = await newOrder(storeId);
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);

    expect(fake.shipments).toHaveLength(1);
    expect((await read(order.id)).shipstation_shipment_id).toBe(fake.shipments[0].shipment_id);
  });

  it('does not adopt an order of the same number from another sales channel', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    fake.shipments.push({
      external_shipment_id: order.number, shipment_id: 'se-theirs', shipment_status: 'pending',
      items: [{ external_order_item_id: 'shopify-1' }],
    });
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);
    expect((await read(order.id)).shipstation_shipment_id).not.toBe('se-theirs');
  });

  it('shows a refused order as not sent, with the reason', async () => {
    const fake = fakeShipStation();
    fake.createFaults = [400];
    const storeId = await newStore();
    const order = await newOrder(storeId);
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);

    expect(fake.shipments).toHaveLength(0);
    const row = await read(order.id);
    expect(row).toMatchObject({ fulfillment_sync_status: 'failed', not_sent: true });
    expect(row.fulfillment_sync_error).toBeTruthy();
  });

  it('does not send a cancelled order, or one belonging to another store', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    await processOrderPushJob({ order_id: order.id, store_id: await newStore() }, fake.network);
    expect((await read(order.id)).fulfillment_sync_status).toBe('pending');

    await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [order.id]);
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);
    expect(fake.shipments).toHaveLength(0);
  });

  it('flags orders placed before the store was connected, but only once it is', async () => {
    const storeId = await newStore({ connected: false });
    const order = await newOrder(storeId);
    await enqueueOrderPush({ orderId: order.id, storeId });
    expect(await read(order.id)).toMatchObject({ fulfillment_sync_status: 'not_applicable', not_sent: false });

    await saveCredentials({
      storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: true, autoSyncInterval: '1hour',
      configuration: {},
    });
    expect((await read(order.id)).not_sent).toBe(true);
  });
});

describe('tracking back', () => {
  const label = (orderNumber: string, tracking: string, over: Json = {}): Json => ({
    external_shipment_id: orderNumber, shipment_id: `se-${orderNumber}`, status: 'completed', voided: false,
    is_return_label: false, tracking_number: tracking, tracking_url: `https://t.example.test/${tracking}`,
    carrier_code: 'apicode-dummy-carrier', service_code: 'ground', ship_date: '2026-12-20T00:00:00Z',
    shipment_cost: { amount: 6.25 }, ...over,
  });

  it('marks an order shipped from its label, once', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    fake.labels = [label(order.number, 'TRK1'), label('SOMEONE-ELSES', 'TRK9')];

    expect((await syncShipmentsPage('k', storeId, 1, fake.network)).updated).toBe(1);
    expect(await read(order.id)).toMatchObject({
      status: 'shipped', tracking_number: 'TRK1', tracking_url: 'https://t.example.test/TRK1',
      carrier_code: 'apicode-dummy-carrie',
    });
    expect((await syncShipmentsPage('k', storeId, 1, fake.network)).updated).toBe(0);
  });

  it('settles on the newest of two parcels', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    fake.labels = [label(order.number, 'TRK1'), label(order.number, 'TRK2')];
    await syncShipmentsPage('k', storeId, 1, fake.network);
    expect((await read(order.id)).tracking_number).toBe('TRK2');
    expect((await syncShipmentsPage('k', storeId, 1, fake.network)).updated).toBe(0);
  });

  it('ignores return, failed and voided labels, and reopens an order whose label was voided', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    fake.labels = [
      label(order.number, 'R', { is_return_label: true }),
      label(order.number, 'E', { status: 'error' }),
      label(order.number, 'V', { voided: true, status: 'voided' }),
    ];
    await syncShipmentsPage('k', storeId, 1, fake.network);
    expect(await read(order.id)).toMatchObject({ status: 'processing', tracking_number: null });

    fake.labels = [label(order.number, 'TRK1')];
    await syncShipmentsPage('k', storeId, 1, fake.network);
    fake.labels = [label(order.number, 'TRK1', { voided: true, status: 'voided' })];
    await syncShipmentsPage('k', storeId, 1, fake.network);
    expect(await read(order.id)).toMatchObject({ status: 'processing', tracking_number: null, shipped_at: null });
  });

  it('reads an order marked shipped without a label', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);
    fake.fulfillments = [{
      shipment_id: fake.shipments[0].shipment_id, tracking_number: 'HAND1', voided: false,
      fulfillment_provider_code: 'external', fulfillment_carrier_friendly_name: 'USPS',
      ship_date: '2026-12-20T00:00:00Z',
    }];
    await syncShipmentsPage('k', storeId, 1, fake.network);
    expect(await read(order.id)).toMatchObject({ status: 'shipped', tracking_number: 'HAND1' });
  });

  it('does not revive a cancelled order or touch another store', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    fake.labels = [label(order.number, 'TRK1')];
    await syncShipmentsPage('k', await newStore(), 1, fake.network);
    expect((await read(order.id)).status).toBe('processing');

    await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [order.id]);
    await syncShipmentsPage('k', storeId, 1, fake.network);
    expect((await read(order.id)).status).toBe('cancelled');
  });

  it('is checked daily for stores still waiting on an order', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const order = await newOrder(storeId);
    await processOrderPushJob({ order_id: order.id, store_id: storeId }, fake.network);
    // Longest-waiting stores go first, and the pass is capped.
    await db.query(`UPDATE orders SET fulfillment_pushed_at = '2000-01-01' WHERE id = $1`, [order.id]);
    await enqueueAwaitingTracking();
    expect(await queuedTrackingSyncs(storeId)).toBe(1);
  });
});

describe('product sync', () => {
  it('keeps the first of two products sharing a SKU, without losing the page', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    fake.products = [
      { product_id: 'p1', sku: 'A 1', name: 'First', active: true },
      { product_id: 'p2', sku: 'A 1', name: 'Twin', active: true },
      { product_id: 'p3', sku: 'A-1', name: 'Same slug', active: true },
    ];
    expect(await syncProductsPage('k', storeId, 1, fake.network)).toMatchObject({ processed: 3, added: 2 });
    expect(await syncProductsPage('k', storeId, 1, fake.network)).toMatchObject({ added: 0, updated: 2 });
  });

  it('pages inventory by cursor, because ShipStation ignores the page number', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const page = async (cursor?: string) => {
      const fetchImpl = (async (input: string | URL | Request) => {
        const second = String(input).includes('cursor=two');
        return new Response(JSON.stringify({
          inventory: [{ sku: second ? 'S2' : 'S1', available: 1, on_hand: 1 }],
          links: { next: second ? {} : { href: 'https://api.shipstation.com/v2/inventory?cursor=two' } },
        }), { status: 200 });
      }) as typeof fetch;
      return runSyncPage('inventory', 'k', storeId, 1, { ...fake.network, fetchImpl }, cursor);
    };
    const first = await page();
    expect(first).toMatchObject({ hasMore: true, cursor: 'two' });
    expect(await page(first.cursor)).toMatchObject({ hasMore: false, added: 1 });
  });

  it('links a product that already exists under the same SKU', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const { productId } = await newOrder(storeId);
    const { rows } = await db.query<{ sku: string }>('SELECT sku FROM products WHERE id = $1', [productId]);
    fake.products = [{ product_id: 'p1', sku: rows[0].sku, name: 'Renamed', active: true }];
    expect(await syncProductsPage('k', storeId, 1, fake.network)).toMatchObject({ added: 0, updated: 1 });
  });

  it('imports a weight, but not a zero one or over one the merchant set', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    const sync = async (value: number) => {
      fake.products = [{ product_id: 'p1', sku: 'W1', name: 'W', active: true, weight: { value, unit: 'ounce' } }];
      await syncProductsPage('k', storeId, 1, fake.network);
      const { rows } = await db.query<{ weight: string; weight_unit: string }>(
        `SELECT weight, weight_unit FROM products WHERE store_id = $1 AND sku = 'W1'`, [storeId]
      );
      return `${Number(rows[0].weight)} ${rows[0].weight_unit}`;
    };
    expect(await sync(12)).toBe('12 oz');
    expect(await sync(0)).toBe('12 oz');
    await db.query(`UPDATE products SET field_locks = ARRAY['weight'] WHERE store_id = $1`, [storeId]);
    expect(await sync(20)).toBe('12 oz');
  });
});

describe('the background queue', () => {
  it('reads every page of a cursor-paged collection, then stops', async () => {
    const storeId = await newStore();
    const cursors: Array<string | null> = [];
    const realFetch = global.fetch;
    global.fetch = (async (input: string | URL | Request) => {
      const cursor = new URL(String(input)).searchParams.get('cursor');
      cursors.push(cursor);
      return new Response(JSON.stringify({
        inventory_warehouses: [{ inventory_warehouse_id: cursor ?? 'one', name: 'Dock' }],
        links: { next: cursor ? {} : { href: 'https://api.shipstation.com/v2/inventory_warehouses?cursor=two' } },
      }), { status: 200 });
    }) as typeof fetch;
    try {
      await enqueueStoreSync(storeId, ['inventory-warehouses']);
      for (let pass = 0; pass < 4; pass++) await jobQueueService.processJobs({ storeId });
    } finally {
      global.fetch = realFetch;
    }
    expect(cursors).toEqual([null, 'two']);
  });
});

describe('webhooks', () => {
  it('subscribes once per event, authenticates deliveries, and unsubscribes only its own', async () => {
    const fake = fakeShipStation();
    const storeId = await newStore();
    fake.hooks = [{ webhook_id: 'theirs', url: 'https://other.example.test/hook', event: 'track' }];

    expect(await registerStoreWebhook(storeId, 'https://shop.example.test', fake.network)).toMatchObject({ ok: true, reused: false });
    expect(await registerStoreWebhook(storeId, 'https://shop.example.test', fake.network)).toMatchObject({ ok: true, reused: true });
    const ours = fake.hooks.filter((hook) => hook.webhook_id !== 'theirs');
    expect(ours.map((hook) => hook.event)).toEqual([...WEBHOOK_EVENTS]);
    expect(ours.every((hook) => hook.name)).toBe(true);

    const token = String(ours[0].url).split('/').pop() ?? '';
    const [{ value: secret }] = ours[0].headers as Array<{ value: string }>;
    const deliver = (header: string) =>
      webhook(
        new NextRequest(String(ours[0].url), {
          method: 'POST',
          headers: { [WEBHOOK_SECRET_HEADER]: header, 'content-type': 'application/json' },
          body: JSON.stringify({ resource_type: 'LABEL_CREATED_V2', data: {} }),
        }),
        { params: Promise.resolve({ storeToken: token }) }
      );
    expect((await deliver('wrong')).status).toBe(401);
    expect(await queuedTrackingSyncs(storeId)).toBe(0);
    expect((await deliver(secret)).status).toBe(200);
    expect(await queuedTrackingSyncs(storeId)).toBe(1);

    expect((await unregisterStoreWebhook(storeId, fake.network)).ok).toBe(true);
    expect(fake.hooks.map((hook) => hook.webhook_id)).toEqual(['theirs']);
  });
});
