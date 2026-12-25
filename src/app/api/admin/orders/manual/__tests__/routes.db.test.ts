/**
 * @jest-environment node
 */

/** Adding, releasing and cancelling an order by hand, through the real admin routes and a real Postgres. */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));
jest.mock('../../../../../../lib/services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';

import { POST as cancel } from '@/app/api/admin/orders/[id]/cancel/route';
import { GET as beforeRelease, POST as release } from '@/app/api/admin/orders/[id]/release/route';
import { requireAuth } from '@/lib/auth/session';
import { db, getPool } from '@/lib/database/connection';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import { saveCredentials } from '@/lib/shipstation/credentials';

import { POST as preview } from '../preview/route';
import { GET as products } from '../products/route';
import { POST as create } from '../route';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const [ownerId, storeId, otherStoreId] = [randomUUID(), randomUUID(), randomUUID()];

const session = requireAuth as unknown as { mockResolvedValue(value: unknown): void; mockRejectedValue(value: unknown): void };
const post = (body?: unknown) =>
  new NextRequest('http://localhost/api', { method: 'POST', ...(body !== undefined && { body: JSON.stringify(body) }) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });

const pickup = (over: Record<string, unknown> = {}) => ({
  items: [{ sku: 'MUG', quantity: 1 }], customer: { first_name: 'Sam', email: 'sam@example.test' }, pickup: true,
  payment_method: 'cash', ...over,
});

/** Preview and add an order, the way the screen does. */
async function add(over: Record<string, unknown> = {}): Promise<string> {
  const priced = await (await preview(post(pickup(over)))).json();
  const added = await (await create(post({ quote_id: priced.data.quoteId }))).json();
  return added.data.orderId;
}
const order = async (id: string) => (await db.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];

(isLocal ? describe : describe.skip)('the routes behind Add order', () => {
  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'M', 'M')`, [ownerId, `routes-${ownerId}@example.test`]);
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo) VALUES ($1, $2, 'Manual', $3, TRUE, TRUE, TRUE)`,
        [id, ownerId, `manual-${id}`]
      );
    }
    await db.query(
      `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active) VALUES ($1, 'MUG', 'Mug', 'mug', 12, 50, TRUE, TRUE)`,
      [storeId]
    );
  });
  beforeEach(() => {
    session.mockResolvedValue({ storeId, userId: ownerId });
    (scheduleStoreDrain as unknown as { mockClear(): void }).mockClear();
  });
  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    for (const table of ['job_queue', 'orders', 'products']) await db.query(`DELETE FROM ${table} WHERE store_id = ANY($1::uuid[])`, [stores]);
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.query('DELETE FROM rate_limits WHERE key LIKE $1', [`manual-order-%:${ownerId}`]);
    await getPool().end();
  });

  it('needs a signed-in merchant', async () => {
    session.mockRejectedValue(new Error('Authentication required'));
    const calls = [preview(post(pickup())), create(post({ quote_id: randomUUID() })), products(post()), cancel(post(), at(randomUUID()))];
    for (const response of await Promise.all(calls)) expect(response.status).toBe(401);
    session.mockResolvedValue({ userId: ownerId });
    expect((await preview(post(pickup()))).status).toBe(404);
  });

  it('finds, prices and adds, and drains the queue only for an email that was asked for', async () => {
    const found = await (await products(new NextRequest('http://localhost/api?q=mug'))).json();
    expect(found.data.items).toEqual([expect.objectContaining({ sku: 'MUG', unitPriceCents: 1200, available: 50 })]);

    expect(await order(await add())).toMatchObject({ emails_shopper: false, source: 'manual' });
    expect(scheduleStoreDrain).not.toHaveBeenCalled();
    expect(await order(await add({ email_shopper: true }))).toMatchObject({ emails_shopper: true });
    expect(scheduleStoreDrain).toHaveBeenCalledWith(storeId);
    // Only a real yes counts.
    expect(await order(await add({ email_shopper: 'false' }))).toMatchObject({ emails_shopper: false });
  });

  it('answers a refusal with the reason, under the right status', async () => {
    const bad = await preview(post(pickup({ items: [{ sku: 'NOPE', quantity: 1 }] })));
    expect([bad.status, (await bad.json()).error]).toEqual([400, 'There is no product with the SKU “NOPE” in this store.']);
    expect((await preview(post())).status).toBe(400);
    for (const body of [{ quote_id: randomUUID() }, {}, null]) expect((await create(post(body))).status).toBe(404);
    // Naming a price in the second step changes nothing: only the id is read.
    const priced = await (await preview(post(pickup()))).json();
    const added = await (await create(post({ quote_id: priced.data.quoteId, total: 1 }))).json();
    expect((await order(added.data.orderId)).total_amount).toBe('12.00');
  });

  it('finishes a pickup when it is released, rather than sending it anywhere', async () => {
    const id = await add();
    expect(await (await release(post(), at(id))).json()).toEqual({ success: true, data: { queued: false, finished: true } });
    expect(await order(id)).toMatchObject({
      status: 'completed', fulfillment_status: 'fulfilled', fulfillment_sync_status: 'not_applicable', fulfillment_hold_released_by: ownerId,
    });
    expect((await release(post(), at(id))).status).toBe(409);
    expect((await cancel(post(), at(id))).status).toBe(409);
  });

  it('says first what to lower in ShipStation, to its own store and only when there is one', async () => {
    const id = await add({ items: [{ sku: 'MUG', quantity: 3 }] });
    const ask = async () => (await (await beforeRelease(post(), at(id))).json()).data.lowerInShipStation;
    expect(await ask()).toEqual([]);
    await saveCredentials({ storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: false, autoSyncInterval: '1hour', configuration: {} });
    expect(await ask()).toEqual([{ sku: 'MUG', name: 'Mug', quantity: 3 }]);
    session.mockResolvedValue({ storeId: otherStoreId, userId: ownerId });
    expect(await ask()).toEqual([]);
    session.mockRejectedValue(new Error('Authentication required'));
    expect((await beforeRelease(post(), at(id))).status).toBe(401);
    await db.query('DELETE FROM store_integrations WHERE store_id = $1', [storeId]);
  });

  it('cancels once, only for its own store, and never an order paid through Stripe', async () => {
    const id = await add();
    session.mockResolvedValue({ storeId: otherStoreId, userId: ownerId });
    expect((await cancel(post(), at(id))).status).toBe(404);
    session.mockResolvedValue({ storeId, userId: ownerId });
    expect((await (await cancel(post(), at(id))).json()).data).toMatchObject({ alreadyCancelled: false, inShipStation: 'no' });
    expect((await (await cancel(post(), at(id))).json()).data).toMatchObject({ alreadyCancelled: true });
    expect((await release(post(), at(id))).status).toBe(409);

    const paid = await add();
    await db.query(`UPDATE orders SET source = 'checkout' WHERE id = $1`, [paid]);
    const refused = await cancel(post(), at(paid));
    expect([refused.status, (await refused.json()).error]).toEqual([409, expect.stringContaining('Refund it in full in Stripe')]);
    expect((await order(paid)).status).toBe('processing');
  });

  it('limits how fast one person can add orders', async () => {
    await db.query(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1000, NOW() + INTERVAL '5 minutes')
       ON CONFLICT (key) DO UPDATE SET count = 1000, reset_at = EXCLUDED.reset_at`, [`manual-order-create:${ownerId}`]);
    const refused = await create(post({ quote_id: randomUUID() }));
    expect([refused.status, (await refused.json()).error]).toEqual([429, 'That is a lot at once. Try again in 5 minutes.']);
  });
});
