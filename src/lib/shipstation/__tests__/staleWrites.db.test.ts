/**
 * @jest-environment node
 */

/** Work that runs in the background must not undo what happened while it ran. Real Postgres, fake ShipStation. */

import { randomUUID } from 'node:crypto';
import { POST as runImport } from '@/app/api/onboarding/import/route';
import { upsertProduct } from '@/app/api/onboarding/_lib/import-writer';
import { newMerchant, prepareSessions, removeMerchants, requestAs } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { postMovement } from '@/lib/inventory/ledger';
import { jobQueueService } from '@/lib/services/jobQueueService';
import { getIntegration, saveCredentials } from '../credentials';
import { enqueueOrderPush, processOrderPushJob } from '../orderPush';
import { syncInventoryPage } from '../sync';
import { fakeShipStation } from '../test-support/fakeShipStation';
import { getOrCreateWebhookSecret, getOrCreateWebhookToken } from '../webhookSecurity';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Save a key for a store, with somewhere to ship from. */
const connect = (storeId: string, apiKey?: string) =>
  saveCredentials({
    storeId, apiKey, isActive: true, autoSyncEnabled: true, autoSyncInterval: '1hour',
    configuration: {
      shipFromAddress: {
        name: 'Dock', phone: '555-0100', address_line1: '1 Way', city_locality: 'Austin',
        state_province: 'TX', postal_code: '78701', country_code: 'US',
      },
    },
  });

/** A product with stock, and its variant. */
async function stocked(storeId: string, units: number, price = 10) {
  const sku = `ST-${randomUUID().slice(0, 8)}`;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, weight)
     VALUES ($1, $2::text, 'Mine', lower($2::text), $4, $3, true, 1) RETURNING id`,
    [storeId, sku, units, price]
  );
  return { id: rows[0].id, sku };
}

/** Units on hand. */
async function onHand(productId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    'SELECT COALESCE(sum(on_hand), 0)::int AS n FROM inventory_levels WHERE product_id = $1', [productId]);
  return rows[0].n;
}

/** A paid order ready to send. */
async function paidOrder(storeId: string, item?: { id: string; sku: string }): Promise<string> {
  const product = item ?? (await stocked(storeId, 5));
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
        shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
        shipping_postal_code, shipping_country, shipping_method, subtotal, total_amount, payment_status, status)
     VALUES ($1, $2, 'a@example.test', 'A', 'B', 'A', 'B', '1 St', 'Austin', 'TX', '78701', 'US', 'standard',
             10, 10, 'paid', 'processing') RETURNING id`,
    [storeId, `T-${randomUUID().slice(0, 8)}`]
  );
  await db.query(
    `INSERT INTO order_items (order_id, store_id, product_id, product_sku, product_name, unit_price, quantity, total_price)
     VALUES ($1, $2, $3, $4, 'Mine', 10, 1, 10)`,
    [rows[0].id, storeId, product.id, product.sku]
  );
  return rows[0].id;
}

beforeAll(prepareSessions);
beforeEach(() => {
  for (const method of ['log', 'info', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});
afterAll(async () => {
  await db.query(`DELETE FROM job_queue WHERE store_id IN (SELECT id FROM stores WHERE store_slug LIKE 'merchant-%')`);
  await removeMerchants();
  await getPool().end();
});

describe('the stock sync', () => {
  /** Answer `/v2/inventory` with ten units, after doing something else first. */
  const reporting = (sku: string, meanwhile: () => Promise<unknown> = async () => undefined) => ({
    fetchImpl: (async () => {
      await meanwhile();
      return Response.json({ inventory: [{ sku, on_hand: 10, available: 10, allocated: 0 }] });
    }) as typeof fetch,
  });

  it('does not put back units that sold while ShipStation was being asked', async () => {
    const { storeId } = await newMerchant();
    const product = await stocked(storeId, 10);
    await syncInventoryPage('key', storeId, 1, reporting(product.sku, () =>
      postMovement({ storeId, productId: product.id, reason: 'sale', delta: -3 })));
    expect(await onHand(product.id)).toBe(7);
  });

  it('still corrects a count that has drifted', async () => {
    const { storeId } = await newMerchant();
    const product = await stocked(storeId, 4);
    await syncInventoryPage('key', storeId, 1, reporting(product.sku));
    expect(await onHand(product.id)).toBe(10);
  });

  /** Units a shopper can buy, as ShipStation reports `allocated` of ten spoken for. */
  const sellableAfterSync = async (storeId: string, product: { id: string; sku: string }, allocated: number) => {
    await syncInventoryPage('key', storeId, 1, {
      fetchImpl: (async () =>
        Response.json({ inventory: [{ sku: product.sku, on_hand: 10, available: 10 - allocated, allocated }] })) as typeof fetch,
    });
    const { rows } = await db.query<{ n: number }>(
      'SELECT sum(available)::int AS n FROM inventory_levels WHERE product_id = $1', [product.id]);
    return rows[0].n;
  };

  it('does not put a sale back on the shelf before ShipStation has been told of it', async () => {
    const { storeId } = await newMerchant();
    const product = await stocked(storeId, 10);
    const orderId = await paidOrder(storeId, product);
    const orderIs = (columns: string) => db.query(`UPDATE orders SET ${columns} WHERE id = $1`, [orderId]);

    expect(await sellableAfterSync(storeId, product, 0)).toBe(9);
    expect(await sellableAfterSync(storeId, product, 0)).toBe(9);

    // Once sent, ShipStation counts it itself. It must not be taken off twice.
    await orderIs(`fulfillment_sync_status = 'pushed', shipstation_shipment_id = 'se-1'`);
    expect(await sellableAfterSync(storeId, product, 1)).toBe(9);

    await orderIs(`fulfillment_sync_status = 'failed', shipstation_shipment_id = NULL, status = 'cancelled'`);
    expect(await sellableAfterSync(storeId, product, 0)).toBe(10);
  });
});

describe('sending an order', () => {
  it('sends it once even when ShipStation is slow to list what it was just given', async () => {
    const { storeId } = await newMerchant();
    await connect(storeId, 'fake-key-for-tests');
    const orderId = await paidOrder(storeId);
    const fake = fakeShipStation();
    const network = {
      ...fake.network,
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) =>
        (init?.method ?? 'GET') === 'GET'
          ? Response.json({ shipments: [] })
          : fake.network.fetchImpl(input, init)) as typeof fetch,
    };

    // Holding the order's row stops the first push between creating the shipment and recording it.
    const other = await getPool().connect();
    await other.query('BEGIN');
    await other.query('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const job = { order_id: orderId, store_id: storeId };
    const first = processOrderPushJob(job, network);
    await pause(300);
    const second = processOrderPushJob(job, network);
    await pause(300);
    await other.query('COMMIT');
    other.release();
    await Promise.all([first, second]);
    expect(fake.shipments).toHaveLength(1);
  });

  it('does not mark an order waiting after a quick worker has sent it', async () => {
    const { storeId } = await newMerchant();
    await connect(storeId, 'fake-key-for-tests');
    const orderId = await paidOrder(storeId);
    const fake = fakeShipStation();
    jest.spyOn(jobQueueService, 'addJob').mockImplementation(async () => {
      await processOrderPushJob({ order_id: orderId, store_id: storeId }, fake.network);
      return 'job';
    });
    await enqueueOrderPush({ orderId, storeId });
    const { rows } = await db.query('SELECT fulfillment_sync_status AS status FROM orders WHERE id = $1', [orderId]);
    expect(rows[0]).toEqual({ status: 'pushed' });
  });
});

describe('the connection', () => {
  it('keeps a key replaced while other settings were being saved', async () => {
    const { storeId } = await newMerchant();
    await connect(storeId, 'old-key');
    const { rows } = await db.query<{ old: string }>(
      'SELECT api_key_encrypted AS old FROM store_integrations WHERE store_id = $1', [storeId]);
    await connect(storeId, 'new-key');
    const fresh = await db.query<{ key: string }>(
      'SELECT api_key_encrypted AS key FROM store_integrations WHERE store_id = $1', [storeId]);
    await db.query('UPDATE store_integrations SET api_key_encrypted = $2 WHERE store_id = $1', [storeId, rows[0].old]);

    const other = await getPool().connect();
    await other.query('BEGIN');
    await other.query('UPDATE store_integrations SET api_key_encrypted = $2 WHERE store_id = $1', [storeId, fresh.rows[0].key]);
    const settings = connect(storeId);
    await pause(300);
    await other.query('COMMIT');
    other.release();
    await settings;
    expect((await getIntegration(storeId))?.credential).toBe('new-key');
  });

  it('has one webhook secret and one address, whoever asks first', async () => {
    const { storeId } = await newMerchant();
    await connect(storeId, 'fake-key-for-tests');
    await db.query('UPDATE store_integrations SET webhook_token = NULL, webhook_secret_encrypted = NULL WHERE store_id = $1', [storeId]);
    const ask = [1, 2, 3, 4, 5];
    expect(new Set(await Promise.all(ask.map(() => getOrCreateWebhookSecret(storeId)))).size).toBe(1);
    expect(new Set(await Promise.all(ask.map(() => getOrCreateWebhookToken(storeId)))).size).toBe(1);
  });
});

describe('the sign-up import', () => {
  const record = (sku: string, over = {}) => ({ product_id: randomUUID(), sku, name: 'Theirs', price: { amount: 25 }, ...over });

  it('keeps what the merchant edited, and the stock it could not look up', async () => {
    const { storeId } = await newMerchant();
    const product = await stocked(storeId, 6, 40);
    await db.query(`UPDATE products SET field_locks = ARRAY['name', 'base_price'] WHERE id = $1`, [product.id]);
    await upsertProduct(record(product.sku), storeId, null as never);
    const { rows } = await db.query('SELECT name, base_price, stock_quantity FROM products WHERE id = $1', [product.id]);
    expect(rows[0]).toEqual({ name: 'Mine', base_price: '40.00', stock_quantity: 6 });
  });

  it('takes the selling price, not the customs value', async () => {
    const { storeId } = await newMerchant();
    const sku = `IM-${randomUUID().slice(0, 8)}`;
    await upsertProduct(record(sku, { customs_value: { amount: 1 } }), storeId, 3);
    const { rows } = await db.query('SELECT base_price FROM products WHERE store_id = $1 AND sku = $2', [storeId, sku]);
    expect(rows[0]).toEqual({ base_price: '25.00' });
  });

  it('cannot be run again over a shop that is already set up', async () => {
    const me = await newMerchant();
    await connect(me.storeId, 'fake-key-for-tests');
    await db.query(
      `INSERT INTO onboarding_sessions (user_id, store_id, current_step, completed_steps, status)
       VALUES ($1, $2, 'publish', ARRAY['account', 'store'], 'completed')`,
      [me.userId, me.storeId]
    );
    const response = await runImport(requestAs('POST', '/api/onboarding/import', me.cookie, { restart: true, skip: true }));
    expect(response.status).toBe(409);
  });
});

describe('the job queue', () => {
  it.each([true, false])('ignores a run that was given up on and replaced (it ends %s)', async (result) => {
    const { storeId } = await newMerchant();
    const id = await jobQueueService.addJob('order_notification', {}, 'low', undefined, { storeId });
    const late = jest.spyOn(jobQueueService as unknown as { processOrderNotificationJob: () => Promise<boolean> }, 'processOrderNotificationJob');
    late.mockImplementation(async () => {
      // What recovery and a second claim do while the first run is still going.
      await db.query(`UPDATE job_queue SET attempts = 1, status = 'processing', started_at = now() WHERE id = $1`, [id]);
      return result;
    });
    await jobQueueService.processJobs({ storeId });
    const { rows } = await db.query('SELECT status, attempts FROM job_queue WHERE id = $1', [id]);
    expect(rows[0]).toEqual({ status: 'processing', attempts: 1 });
  });
});
