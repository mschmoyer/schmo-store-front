/**
 * @jest-environment node
 */

/** The shopper's order emails, from the real queue and database to a fake Resend. */

import { randomUUID } from 'node:crypto';
import { createPaidOrder } from '@/lib/billing/orders';
import { db, getPool } from '@/lib/database/connection';
import { jobQueueService } from '@/lib/services/jobQueueService';
import { syncShipmentsPage } from '@/lib/shipstation/sync';
import { describeTracking } from '../order-templates';

interface Sent {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  reply_to?: string;
  key: string | null;
}

const users: string[] = [];
const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
const realFetch = global.fetch;
let sent: Sent[] = [];
let resendStatus = 200;

beforeEach(() => {
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
  process.env.RESEND_API_KEY = 'fake-key-for-tests';
  process.env.EMAIL_FROM = 'RebelShops <security@shops.example.test>';
  sent = [];
  resendStatus = 200;
  global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) !== 'https://api.resend.com/emails') throw new Error(`Unexpected request to ${String(input)}`);
    if (resendStatus === 200) {
      sent.push({ ...(JSON.parse(String(init?.body)) as Sent), key: new Headers(init?.headers).get('idempotency-key') });
    }
    return new Response('{}', { status: resendStatus });
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});
afterAll(async () => {
  for (const [name, value] of [['RESEND_API_KEY', saved.key], ['EMAIL_FROM', saved.from]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await db.query('DELETE FROM job_queue WHERE store_id IN (SELECT id FROM stores WHERE owner_id = ANY($1::uuid[]))', [users]);
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
  await getPool().end();
});

/** A store and the paid order a shopper just placed in it, as checkout writes it. */
async function placeOrder(storeName = 'Fern & Co', product = 'Oak <Bowl>') {
  const tag = randomUUID();
  const ownerEmail = `owner-${tag}@example.test`;
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'O', 'O') RETURNING id`, [ownerEmail]);
  users.push(user.rows[0].id);
  const store = await db.query<{ id: string }>(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, $2, $3, true, false) RETURNING id`, [user.rows[0].id, storeName, `mail-${tag}`]);
  const storeId = store.rows[0].id;
  const row = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory)
     VALUES ($1, $2, $3, $2, 19.99, 10, true) RETURNING id`, [storeId, `sku-${tag}`, product]);
  const input = {
    storeId,
    items: [{ productId: row.rows[0].id, sku: `sku-${tag}`, name: product, imageUrl: null, unitPriceCents: 1999, quantity: 2, lineTotalCents: 3998 }],
    totals: { subtotalCents: 3998, discountCents: 500, shippingCents: 999, taxCents: 0, totalCents: 4497 },
    currency: 'usd',
    customer: { email: 'shopper@example.test', firstName: 'Ada', lastName: 'L', phone: '' },
    shippingAddress: { addressLine1: '1 Way', addressLine2: '', city: 'Austin', state: 'TX', postalCode: '78701', country: 'US' },
    shippingMethod: 'expedited', couponId: null, stripeCheckoutSessionId: `cs_${tag}`, stripePaymentIntentId: null,
    stripeAccountId: null, amountCapturedCents: 4497, applicationFeeCents: null,
  } as unknown as Parameters<typeof createPaidOrder>[0];
  return { storeId, ownerEmail, input, ...(await createPaidOrder(input)) };
}

/** Run everything queued for a store. */
const drain = (storeId: string) => jobQueueService.processJobs({ storeId, maxPasses: 5 });

/** Sync one label for an order, as a webhook would. */
async function ship(storeId: string, orderNumber: string, tracking: string, over: Record<string, unknown> = {}) {
  const label = {
    external_shipment_id: orderNumber, shipment_id: `se-${orderNumber}`, status: 'completed', voided: false,
    is_return_label: false, tracking_number: tracking, carrier_code: 'stamps_com', ship_date: new Date().toISOString(), ...over,
  };
  const fetchImpl = (async (input: string | URL | Request) =>
    new Response(JSON.stringify(String(input).includes('/labels') ? { labels: [label] } : { fulfillments: [] }), { status: 200 })) as typeof fetch;
  await syncShipmentsPage('k', storeId, 1, { fetchImpl, sleepImpl: async () => undefined });
}

describe('order confirmation', () => {
  it('goes to the shopper once, in the store’s name, with what they paid', async () => {
    const order = await placeOrder();
    await drain(order.storeId);
    await createPaidOrder(order.input); // Stripe redelivers.
    await drain(order.storeId);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: ['shopper@example.test'], from: 'Fern & Co <orders@shops.example.test>', reply_to: order.ownerEmail,
    });
    expect(sent[0].key).toContain(order.orderId);
    for (const part of [order.orderNumber, '2 x Oak <Bowl> - $39.98', 'Discount: -$5.00', 'Expedited Shipping: $9.99', 'Total: $44.97', 'Austin, TX 78701']) {
      expect(sent[0].text).toContain(part);
    }
    expect(sent[0].html).toContain('Oak &lt;Bowl&gt;');
    expect(sent[0].html).not.toContain('<Bowl>');
  });

  it('does not let a store name change the sender', async () => {
    const order = await placeOrder('Bank" <ceo@bank.test>,\r\nBcc: x@y.test');
    await drain(order.storeId);
    expect(sent[0].from).toMatch(/^[^<>@,"\r\n]+ <orders@shops\.example\.test>$/);
    expect(sent[0].subject).not.toMatch(/[\r\n]/);
  });

  it('keeps the order when Resend is down, and sends on the retry', async () => {
    const order = await placeOrder();
    resendStatus = 500;
    await drain(order.storeId);
    expect(sent).toHaveLength(0);

    resendStatus = 200;
    await db.query(`UPDATE job_queue SET scheduled_at = NOW() WHERE store_id = $1`, [order.storeId]);
    await drain(order.storeId);
    expect(sent).toHaveLength(1);
  });

  it('records that nothing was sent when email is not configured', async () => {
    delete process.env.RESEND_API_KEY;
    const order = await placeOrder();
    await drain(order.storeId);
    const { rows } = await db.query(`SELECT email_sent, email_error, sent_at FROM shipment_notifications WHERE order_id = $1`, [order.orderId]);
    expect(rows).toEqual([{ email_sent: false, email_error: 'Email is not configured', sent_at: null }]);
  });

  it('is not sent for an order cancelled first', async () => {
    const order = await placeOrder();
    await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [order.orderId]);
    await drain(order.storeId);
    expect(sent).toHaveLength(0);
  });
});

describe('order shipped', () => {
  /** An order whose confirmation is already out of the way. */
  async function confirmed() {
    const order = await placeOrder();
    await drain(order.storeId);
    sent = [];
    return order;
  }

  it('is sent once per parcel, with a tracking link and no prices', async () => {
    const order = await confirmed();
    await ship(order.storeId, order.orderNumber, 'TRK1');
    await drain(order.storeId);
    await ship(order.storeId, order.orderNumber, 'TRK1');
    await drain(order.storeId);

    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain('has shipped');
    expect(sent[0].text).toContain('Carrier: USPS');
    expect(sent[0].text).toContain('https://tools.usps.com/go/TrackConfirmAction?tLabels=TRK1');
    expect(sent[0].text).not.toContain('$');

    await ship(order.storeId, order.orderNumber, 'TRK2');
    await drain(order.storeId);
    expect(sent).toHaveLength(2);
  });

  it('says nothing about a label voided before the email went out', async () => {
    const order = await confirmed();
    await ship(order.storeId, order.orderNumber, 'TRK1');
    await ship(order.storeId, order.orderNumber, 'TRK1', { voided: true, status: 'voided' });
    await drain(order.storeId);
    expect(sent).toHaveLength(0);
  });

  it('does not announce a parcel that left long ago, as on a first sync', async () => {
    const order = await confirmed();
    await ship(order.storeId, order.orderNumber, 'TRK1', { ship_date: new Date(Date.now() - 10 * 86_400_000).toISOString() });
    await drain(order.storeId);
    expect(sent).toHaveLength(0);
  });

  it('is not sent for another store’s order', async () => {
    const [mine, theirs] = [await confirmed(), await confirmed()];
    await jobQueueService.addJob('order_notification',
      { order_id: theirs.orderId, store_id: mine.storeId, notification_type: 'confirmation' }, 'medium', undefined, { storeId: mine.storeId });
    await drain(mine.storeId);
    expect(sent).toHaveLength(0);
  });
});

it('names carriers a shopper knows, and never links to anything but a web address', () => {
  expect(describeTracking('ups_walleted', '1Z', null)).toEqual({ carrier: 'UPS', trackingUrl: 'https://www.ups.com/track?tracknum=1Z' });
  expect(describeTracking('apicode-dummy-carrier', 'X', 'javascript:alert(1)')).toEqual({ carrier: null, trackingUrl: null });
  expect(describeTracking('Royal Mail', 'X', 'https://t.test/X')).toEqual({ carrier: 'Royal Mail', trackingUrl: 'https://t.test/X' });
});
