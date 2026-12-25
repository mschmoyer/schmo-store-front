/**
 * @jest-environment node
 */

/** Held orders and variant lines, through the real admin routes and a real Postgres. */

jest.unmock('@/lib/database/connection');
jest.mock('../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));
jest.mock('../../../../../lib/services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';

import { GET as detail } from '@/app/api/admin/orders/[id]/route';
import { POST as push } from '@/app/api/admin/orders/[id]/push/route';
import { POST as release } from '@/app/api/admin/orders/[id]/release/route';
import { GET as list } from '@/app/api/admin/orders/route';
import { GET as confirm } from '@/app/api/checkout/confirm/route';
import { requireAuth } from '@/lib/auth/session';
import { db, getPool } from '@/lib/database/connection';
import { processOrderEmailJob } from '@/lib/email/order-emails';
import { saveCredentials } from '@/lib/shipstation/credentials';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const otherStoreId = randomUUID();
const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
let held: string;
let failed: string;

const signIn = (store: string) =>
  (requireAuth as unknown as { mockResolvedValue(value: unknown): void }).mockResolvedValue({ storeId: store, userId: ownerId });
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (query = '') => new NextRequest(`http://localhost/api/admin/orders${query}`);
const post = () => new NextRequest('http://localhost/api', { method: 'POST' });

/** A paid, hour-old order with two variant lines of one product. */
async function order(hold: string | null, syncStatus: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
       shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
       shipping_postal_code, billing_first_name, billing_last_name, billing_address_line1, billing_city,
       billing_state, billing_postal_code, subtotal, total_amount, payment_method, payment_status, status,
       fulfillment_hold_reason, fulfillment_sync_status, stripe_checkout_session_id, created_at)
     VALUES ($1, $2, 'shopper@example.test', 'Ada', 'L', 'Ada', 'L', '1 Way', 'Austin', 'TX', '78701',
       'Ada', 'L', '1 Way', 'Austin', 'TX', '78701', 40, 40, 'card', 'paid', 'processing', $3, $4, $5,
       LOCALTIMESTAMP - INTERVAL '1 hour') RETURNING id`,
    [storeId, `H-${randomUUID().slice(0, 12)}`, hold, syncStatus, `cs_${randomUUID()}`]
  );
  const product = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, track_inventory)
     VALUES ($1, $2, 'Tee', $2, 20, FALSE) RETURNING id`,
    [storeId, randomUUID()]
  );
  for (const [size, colour] of [['L', 'Black'], ['XL', '<i>Red</i>']]) {
    await db.query(
      `INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name, unit_price,
         quantity, total_price, variant_title, variant_options)
       VALUES ($1, $2, $3, 'TEE', 'Tee', 20, 1, 20, $4, $5)`,
      [storeId, rows[0].id, product.rows[0].id, `${size} / ${colour}`,
        JSON.stringify([{ name: 'Size', value: size }, { name: 'Color', value: colour }])]
    );
  }
  return rows[0].id;
}

/** The list as the merchant's browser receives it. */
async function listed(query = '') {
  const body = await (await list(get(query))).json();
  return body.data as {
    orders: { id: string; holdReason: string | null; notInShipStation: boolean; itemCount: number }[];
    summary: { held: number; notInShipStation: number; unshippedCount: number; awaitingTracking: number };
  };
}

(isLocal ? describe : describe.skip)('held orders in the admin', () => {
  beforeAll(async () => {
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `held-${ownerId}@example.test`, 'H']);
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
         VALUES ($1, $2, 'Held', $3, TRUE, TRUE, TRUE)`, [id, ownerId, `held-${id}`]);
    }
    await saveCredentials({
      storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: false,
      autoSyncInterval: '1hour', configuration: {}
    });
    held = await order('Paid, but check before shipping. Tee (L / Black) ran out.', 'on_hold');
    failed = await order(null, 'failed');
  });

  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    await db.query('DELETE FROM job_queue WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM orders WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await getPool().end();
    process.env.RESEND_API_KEY = saved.key ?? '';
    process.env.EMAIL_FROM = saved.from ?? '';
  });

  beforeEach(() => signIn(storeId));

  it('counts a held order as held, not as failing to reach ShipStation', async () => {
    const all = await listed();
    expect(all.summary).toMatchObject({ held: 1, notInShipStation: 1, unshippedCount: 2 });
    expect(all.orders.find((o) => o.id === held)).toMatchObject({
      holdReason: expect.stringContaining('ran out'), notInShipStation: false, itemCount: 2
    });
    expect(all.orders.find((o) => o.id === failed)).toMatchObject({ holdReason: null, notInShipStation: true });
    expect((await listed('?status=held')).orders.map((o) => o.id)).toEqual([held]);
    expect((await listed('?status=not_in_shipstation')).orders.map((o) => o.id)).toEqual([failed]);
  });

  it('does not chase an order with nothing to send for ShipStation or a tracking number', async () => {
    const before = (await listed()).summary;
    const id = await order(null, 'failed');
    await db.query(`UPDATE orders SET status = 'shipped', source = 'manual', shipping_method = 'pickup' WHERE id = $1`, [id]);
    expect((await listed('?status=shipped')).orders).toMatchObject([{ id, source: 'manual', shippingMethod: 'pickup' }]);
    expect((await listed()).summary).toMatchObject({ awaitingTracking: before.awaitingTracking });
    await db.query(`UPDATE orders SET status = 'processing' WHERE id = $1`, [id]);
    expect((await listed()).summary).toMatchObject({ notInShipStation: before.notInShipStation });
    await db.query(`UPDATE orders SET shipping_method = NULL WHERE id = $1`, [id]);
    expect((await listed()).summary).toMatchObject({ notInShipStation: before.notInShipStation + 1 });
    await db.query('DELETE FROM orders WHERE id = $1', [id]);
  });

  it('returns each line’s variant', async () => {
    const body = await (await detail(get(), context(held))).json();
    expect(body.data.order.is_held).toBe(true);
    expect(body.data.items.map((i: { variantTitle: string }) => i.variantTitle).sort())
      .toEqual(['L / Black', 'XL / <i>Red</i>']);
    expect(body.data.items[0].variantOptions[0].name).toBe('Size');
  });

  it('shows the variant on the confirmation page data', async () => {
    const { rows } = await db.query<{ s: string }>(
      'SELECT stripe_checkout_session_id AS s FROM orders WHERE id = $1', [held]);
    await db.query(
      `INSERT INTO checkout_sessions (store_id, stripe_checkout_session_id, order_id, status, total_amount,
         currency, subtotal, expires_at)
       VALUES ($1, $2, $3, 'completed', 40, 'usd', 40, NOW() + INTERVAL '1 hour')`,
      [storeId, rows[0].s, held]);
    const body = await (await confirm(new NextRequest(`http://localhost/api/checkout/confirm?session_id=${rows[0].s}`))).json();
    expect(body.data.order.items.map((i: { variantTitle: string }) => i.variantTitle)).toContain('L / Black');
  });

  it('puts the options on each line of the email, escaped', async () => {
    process.env.RESEND_API_KEY = 'fake-key-for-tests';
    process.env.EMAIL_FROM = 'RebelShops <security@shops.example.test>';
    let sent = { text: '', html: '' };
    await processOrderEmailJob(
      { order_id: held, store_id: storeId, notification_type: 'confirmation', tracking_number: null },
      (async (_: unknown, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body));
        return new Response('{}');
      }) as typeof fetch
    );
    expect(sent.text).toContain('1 x Tee (Size: L, Color: Black)');
    expect(sent.html).toContain('Tee (Size: XL, Color: &lt;i&gt;Red&lt;/i&gt;)');
    expect(sent.html).not.toContain('<i>Red');
  });

  it('will not send a held order by hand, and leaves it held', async () => {
    const response = await push(post(), context(held));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('Release it first');
  });

  it('keeps another shop away from it', async () => {
    signIn(otherStoreId);
    expect((await detail(get(), context(held))).status).toBe(404);
    expect((await release(post(), context(held))).status).toBe(409);
    expect((await listed('?status=held')).orders).toEqual([]);
  });

  it('will not send an order that has already shipped, been cancelled or been refunded', async () => {
    const { rows: [before] } = await db.query<{ status: string; payment_status: string }>(
      'SELECT status, payment_status FROM orders WHERE id = $1', [held]);
    for (const [status, payment] of [['shipped', 'paid'], ['cancelled', 'paid'], ['processing', 'refunded']]) {
      await db.query('UPDATE orders SET status = $2, payment_status = $3 WHERE id = $1', [held, status, payment]);
      expect((await release(post(), context(held))).status).toBe(409);
    }
    await db.query('UPDATE orders SET status = $2, payment_status = $3 WHERE id = $1', [held, before.status, before.payment_status]);
  });

  it('releases once, queues it, and stops counting it as held', async () => {
    const response = await release(post(), context(held));
    expect(await response.json()).toEqual({ success: true, data: { queued: true } });
    expect((await release(post(), context(held))).status).toBe(409);
    const after = await listed();
    /* An hour old, but only just released: it is given time before it counts as missing. */
    expect(after.summary).toMatchObject({ held: 0, notInShipStation: 1 });
    const { rows } = await db.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM job_queue WHERE store_id = $1 AND job_type = 'shipstation_order_push'`,
      [storeId]);
    expect(rows[0].n).toBe(1);
  });
});
