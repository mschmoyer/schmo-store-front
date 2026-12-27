/**
 * @jest-environment node
 */

/**
 * Stock, when an order added by hand meets the ShipStation inventory sync. ShipStation is not told about these
 * sales, or not yet, so it goes on reporting the units as there. A real Postgres and a fake ShipStation.
 */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'node:crypto';
import { db, getPool } from '@/lib/database/connection';
import { saveCredentials } from '@/lib/shipstation/credentials';
import { processOrderPushJob } from '@/lib/shipstation/orderPush';
import { syncInventoryPage } from '@/lib/shipstation/sync';
import { fakeShipStation } from '@/lib/shipstation/test-support/fakeShipStation';
import { repriceCart } from '../../cart';
import {
  cancelManualOrder,
  createManualOrder,
  previewManualOrder,
  stockToLowerInShipStation,
  type ManualOrderAuthor,
} from '..';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const [ownerId, storeId, otherStoreId] = [randomUUID(), randomUUID(), randomUUID()];
const at = (store = storeId): ManualOrderAuthor => ({ storeId: store, userId: ownerId, connection: null });
const ADDRESS = { line1: '1 Way', city: 'Austin', state: 'TX', postal_code: '78701' };

/** A product with five to sell, five in ShipStation. */
async function mug(store = storeId, sku = `S-${randomUUID().slice(0, 8)}`, tracked = true) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active, weight, weight_unit)
     VALUES ($1, $2::text, 'Mug', $2::text, 10, 5, $3, TRUE, 6, 'oz') RETURNING id`, [store, sku, tracked]);
  return { id: rows[0].id, sku };
}

/** Sell some by hand. Collected in person unless it is told to ship. */
async function sell(skus: string | string[], quantity: number, ship = false, store = storeId): Promise<string> {
  const { quoteId } = await previewManualOrder(at(store), {
    items: [skus].flat().map((sku) => ({ sku, quantity })), customer: { first_name: 'Sam' }, payment_method: 'cash',
    ...(ship ? { address: ADDRESS } : { pickup: true }),
  });
  return (await createManualOrder(at(store), quoteId)).orderId;
}

/** Sync what ShipStation reports. `during` runs once it has counted, before its answer is applied. */
async function sync(skus: string | string[], onHand: number, { allocated = 0, during = async () => {}, store = storeId } = {}) {
  const fetchImpl = (async () => {
    const body = JSON.stringify({
      inventory: [skus].flat().map((sku) => ({ sku, on_hand: onHand, allocated, available: onHand - allocated })),
    });
    await during();
    return new Response(body, { headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  await syncInventoryPage('key', store, 1, { fetchImpl });
}

const onHand = async (id: string) =>
  (await db.query<{ n: number }>('SELECT SUM(on_hand)::int AS n FROM inventory_levels WHERE product_id = $1', [id])).rows[0].n;
/** How many a shopper could buy: the most checkout will take. */
async function sellable(id: string, store = storeId): Promise<number> {
  const { rejected } = await repriceCart({ storeId: store, items: [{ product_id: id, quantity: 900 }] });
  return rejected[0].available ?? 0;
}
const ledger = async (id: string) =>
  (await db.query<{ line: string }>(
    `SELECT reason || ' ' || delta AS line FROM inventory_transactions
      WHERE product_id = $1 AND reason <> 'initial_stock' ORDER BY sequence`, [id])).rows.map((row) => row.line);

const release = (id: string) => db.query('UPDATE orders SET fulfillment_hold_released_at = NOW() WHERE id = $1', [id]);
const finish = (id: string) =>
  db.query(`UPDATE orders SET status = 'completed', fulfillment_status = 'fulfilled', fulfillment_hold_released_at = NOW() WHERE id = $1`, [id]);
const send = (id: string, fake = fakeShipStation()) =>
  processOrderPushJob({ order_id: id, store_id: storeId }, fake.network).then(() => fake);

(isLocal ? describe : describe.skip)('a sale by hand and the ShipStation stock sync', () => {
  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'M', 'M')`, [ownerId, `stock-${ownerId}@example.test`]);
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo) VALUES ($1, $2, 'Stock', $3, TRUE, TRUE, TRUE)`,
        [id, ownerId, `stock-${id}`]);
    }
    await saveCredentials({
      storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: false, autoSyncInterval: '1hour',
      configuration: {
        shipFromAddress: {
          name: 'Dock', phone: '555-0100', address_line1: '1 Way', city_locality: 'Austin', state_province: 'TX',
          postal_code: '78701', country_code: 'US',
        },
      },
    });
  });
  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
  });
  afterEach(() => { jest.restoreAllMocks(); });
  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    for (const table of ['job_queue', 'orders', 'products', 'inventory']) {
      await db.query(`DELETE FROM ${table} WHERE store_id = ANY($1::uuid[])`, [stores]);
    }
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await getPool().end();
  });

  it('keeps every open sale off the shelf, through any number of syncs', async () => {
    const { id, sku } = await mug();
    await sell(sku, 2);
    await sell(sku, 1, true);
    await sync(sku, 5);
    await sync(sku, 5);
    expect(await sellable(id)).toBe(2);
    // They are still on the shelf, so they are on hand and set aside.
    expect(await onHand(id)).toBe(5);
    expect(await ledger(id)).toEqual(['sale -2', 'sale -1', 'sync_correction 3']);

    // Four more arrive in ShipStation.
    await sync(sku, 9);
    expect(await sellable(id)).toBe(6);
  });

  it('sets nothing aside for another item or another store', async () => {
    const [mine, untouched] = [await mug(), await mug()];
    const theirs = await mug(otherStoreId, mine.sku);
    await sell(mine.sku, 3);
    await sync(mine.sku, 5);
    await sync(untouched.sku, 5);
    await sync(theirs.sku, 5, { store: otherStoreId });
    expect([await sellable(mine.id), await sellable(untouched.id), await sellable(theirs.id, otherStoreId)]).toEqual([2, 5, 5]);
  });

  it('shows none left, rather than failing the page, when ShipStation counts fewer than were sold', async () => {
    const { id, sku } = await mug();
    const orderId = await sell(sku, 3);
    await sync(sku, 1);
    expect(await sellable(id)).toBe(0);
    await cancelManualOrder(at(), orderId);
    expect(await sellable(id)).toBe(1);
  });

  it('believes ShipStation again once the order is finished, so the merchant has to lower its count', async () => {
    const { id, sku } = await mug();
    const orderId = await sell(sku, 3);
    expect(await stockToLowerInShipStation(storeId, orderId)).toEqual([{ sku, name: 'Mug', quantity: 3 }]);
    // Lowered first, as they are told to. Too little for a moment, and then right.
    await sync(sku, 2);
    await finish(orderId);
    await sync(sku, 2);
    expect(await sellable(id)).toBe(2);
    expect(await stockToLowerInShipStation(storeId, orderId)).toEqual([]);
  });

  it('only asks for that when ShipStation is connected, counts the item and will not be sent the order', async () => {
    const [counted, uncounted] = [await mug(), await mug(storeId, undefined, false)];
    expect(await stockToLowerInShipStation(storeId, await sell(counted.sku, 1, true))).toEqual([]);
    expect(await stockToLowerInShipStation(storeId, await sell(uncounted.sku, 1))).toEqual([]);
    const orderId = await sell(counted.sku, 1);
    expect(await stockToLowerInShipStation(otherStoreId, orderId)).toEqual([]);

    await db.query('UPDATE store_integrations SET is_active = FALSE WHERE store_id = $1', [storeId]);
    expect(await stockToLowerInShipStation(storeId, orderId)).toEqual([]);
    await db.query('UPDATE store_integrations SET is_active = TRUE WHERE store_id = $1', [storeId]);
    expect(await stockToLowerInShipStation(storeId, orderId)).toHaveLength(1);
  });

  describe('while an order is on its way to ShipStation', () => {
    it('never shows more than are left: held, released, failed, sent and shipped', async () => {
      const { id, sku } = await mug();
      const orderId = await sell(sku, 3, true);
      const left: number[] = [];
      const look = async (reported: number, allocated = 0) => {
        await sync(sku, reported, { allocated });
        left.push(await sellable(id));
      };
      await look(5);
      await release(orderId);
      await look(5);

      // It arrived, but the answer was lost. ShipStation has set three aside, and we cannot know that it has.
      const fake = fakeShipStation();
      const reads = fake.network.fetchImpl;
      fake.createFaults = ['lost'];
      fake.network.fetchImpl = (async (url: string, init?: RequestInit) => {
        if (fake.shipments.length > 0) throw new TypeError('fetch failed');
        return reads(url, init);
      }) as typeof fetch;
      await send(orderId, fake);
      await look(5, 3);
      expect(left).toEqual([2, 2, 0]);

      fake.network.fetchImpl = reads;
      await send(orderId, fake);
      expect(fake.shipments).toHaveLength(1);
      await look(5, 3);
      await db.query(`UPDATE orders SET status = 'shipped', shipped_at = LOCALTIMESTAMP WHERE id = $1`, [orderId]);
      await look(2);
      expect(left).toEqual([2, 2, 0, 2, 2]);
    });

    it('does not trust a count ShipStation took before the order reached it', async () => {
      const { id, sku } = await mug();
      const orderId = await sell(sku, 3, true);
      await release(orderId);
      await sync(sku, 5, { during: async () => { await send(orderId); } });
      expect(await sellable(id)).toBe(2);
      await sync(sku, 5, { allocated: 3 });
      expect(await sellable(id)).toBe(2);
    });
  });

  it('holds when sales, cancellations and syncs all run at once', async () => {
    // ShipStation lists them in the opposite order to the one an order locks them in.
    const pair = [await mug(), await mug()].sort((a, b) => (a.id < b.id ? 1 : -1));
    const skus = pair.map((item) => item.sku);
    await sync(skus, 100);
    const orders = await Promise.all(Array.from({ length: 6 }, () => sell(skus, 2)));
    await Promise.all([
      ...orders.slice(0, 3).map((orderId) => cancelManualOrder(at(), orderId)),
      ...Array.from({ length: 4 }, () => sell(skus, 5)),
      ...Array.from({ length: 6 }, () => sync(skus, 100)),
    ]);
    // Three orders of two and four of five are open, whatever order that happened in.
    expect(await Promise.all(pair.map((item) => sellable(item.id)))).toEqual([74, 74]);
    await sync(skus, 100);
    expect(await Promise.all(pair.map((item) => sellable(item.id)))).toEqual([74, 74]);
    expect(await Promise.all(pair.map((item) => onHand(item.id)))).toEqual([100, 100]);
  });

  describe('cancelling', () => {
    it('adds the units back when no sync has counted them since', async () => {
      const { id, sku } = await mug();
      await sync(sku, 9);
      const orderId = await sell(sku, 3);
      await cancelManualOrder(at(), orderId);
      expect([await onHand(id), await sellable(id)]).toEqual([9, 9]);
    });

    it('frees them, rather than adding them twice, once a sync has counted them', async () => {
      const { id, sku } = await mug();
      const [orderId] = [await sell(sku, 3), await sell(sku, 1)];
      await sync(sku, 9);
      expect([await onHand(id), await sellable(id)]).toEqual([9, 5]);
      expect(await cancelManualOrder(at(), orderId)).toMatchObject({ inShipStation: 'no', stockNotes: [] });
      expect([await onHand(id), await sellable(id)]).toEqual([9, 8]);
      await cancelManualOrder(at(), orderId);
      await sync(sku, 9);
      expect([await onHand(id), await sellable(id)]).toEqual([9, 8]);
    });

    it('leaves them set aside when the order was sent after that, until it is cancelled in ShipStation', async () => {
      const { id, sku } = await mug();
      const orderId = await sell(sku, 3, true);
      await sync(sku, 9);
      await release(orderId);
      await send(orderId);
      expect(await cancelManualOrder(at(), orderId)).toMatchObject({
        inShipStation: 'yes', stockNotes: [expect.stringContaining('was left alone')],
      });
      expect([await onHand(id), await sellable(id)]).toEqual([9, 6]);
      await sync(sku, 9);
      expect([await onHand(id), await sellable(id)]).toEqual([9, 9]);
    });

    it('leaves them alone when a sync has counted them since ShipStation got the order', async () => {
      const { id, sku } = await mug();
      const orderId = await sell(sku, 3, true);
      await release(orderId);
      await send(orderId);
      await sync(sku, 5, { allocated: 3 });
      expect(await onHand(id)).toBe(5);
      const { stockNotes } = await cancelManualOrder(at(), orderId);
      expect(stockNotes).toEqual([expect.stringContaining('was left alone')]);
      expect(await onHand(id)).toBe(5);
    });
  });
});
