/**
 * @jest-environment node
 */

/**
 * A coupon's limits, when several shoppers check out at once. Real Postgres, because the rule is a row
 * lock; Stripe is replaced at its network edge.
 */

jest.mock('../../services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));
jest.mock('../payment-accounts', () => ({
  getPaymentAccountForStore: async () => ({ stripeAccountId: 'acct_1', chargesEnabled: true, applicationFeeBps: 0 }),
  computeApplicationFeeCents: () => 0,
}));
jest.mock('../../stripe/client', () => ({
  getStripe: jest.fn(),
  getAppBaseUrl: () => 'https://shop.test',
  isStripeConfigured: () => true,
  StripeNotConfiguredError: class extends Error {},
}));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST as checkoutRoute } from '@/app/api/checkout/session/route';
import { newMerchant, prepareSessions, removeMerchants } from '@/lib/auth/test-support/merchant';
import { expireCheckout, getCheckoutSnapshot } from '../checkout-sessions';
import { createPaidOrder, recordRefund } from '../orders';
import { db, getPool } from '@/lib/database/connection';
import { getStripe } from '@/lib/stripe/client';

let storeId = '';
let productId = '';

/** Make a coupon and return its code. */
async function coupon(percent: number, limit: number | null, perCustomer: number | null): Promise<string> {
  const code = `C${randomUUID().slice(0, 8).toUpperCase()}`;
  await db.query(
    `INSERT INTO coupons (store_id, code, name, discount_type, discount_value, usage_limit, usage_limit_per_customer)
     VALUES ($1, $2, 'Test', 'percentage', $3, $4, $5)`,
    [storeId, code, percent, limit, perCustomer]
  );
  return code;
}

/** Orders a coupon has discounted, and what the merchant is shown. */
async function uses(code: string): Promise<{ orders: number; count: number }> {
  const { rows } = await db.query<{ orders: number; count: number }>(
    `SELECT (SELECT count(*)::int FROM coupon_usage u WHERE u.coupon_id = c.id) AS orders, used_count AS count
       FROM coupons c WHERE store_id = $1 AND code = $2`,
    [storeId, code]
  );
  return rows[0];
}

const email = () => `${randomUUID().slice(0, 8)}@example.test`;

/** Check out one item through the real route, from an address of its own. */
async function checkout(
  couponCode: string,
  customer = email(),
  over: Record<string, unknown> = {},
  from = `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join('.')}`
) {
  const response = await checkoutRoute(
    new NextRequest('https://shop.test/api/checkout/session', {
      method: 'POST',
      headers: { 'x-forwarded-for': from },
      body: JSON.stringify({
        storeId,
        items: [{ product_id: productId, quantity: 1 }],
        couponCode,
        customer: { firstName: 'A', lastName: 'B', email: customer },
        shippingAddress: { addressLine1: '1 St', city: 'Portland', state: 'OR', postalCode: '97201' },
        ...over,
      }),
    })
  );
  const body = await response.json();
  return { status: response.status, body, discounted: Boolean(body.data?.coupon) };
}

/** Write the paid order for a session, as the webhook does. */
async function pay(sessionId: string) {
  const snapshot = (await getCheckoutSnapshot(sessionId))!;
  return createPaidOrder({
    storeId, items: snapshot.items, totals: snapshot.totals, currency: 'USD', customer: snapshot.customer,
    shippingAddress: snapshot.shippingAddress, shippingMethod: snapshot.shippingMethod, couponId: snapshot.couponId,
    stripeCheckoutSessionId: sessionId, stripePaymentIntentId: `pi_${sessionId}`, stripeAccountId: 'acct_1',
    amountCapturedCents: snapshot.totals.totalCents, applicationFeeCents: null,
  });
}

beforeAll(async () => {
  prepareSessions();
  ({ storeId } = await newMerchant());
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, requires_shipping, is_active)
     VALUES ($1, 'LIMIT', 'Gift card', 'limit', 20, 0, FALSE, FALSE, TRUE) RETURNING id`,
    [storeId]
  );
  productId = rows[0].id;
  (getStripe as unknown as ReturnType<typeof jest.fn>).mockReturnValue({
    coupons: { create: async () => ({ id: `co_${randomUUID()}` }) },
    checkout: {
      sessions: {
        create: async (params: { expires_at: number }) => ({
          id: `cs_${randomUUID()}`, url: 'https://stripe.test', expires_at: params.expires_at,
        }),
        expire: async () => undefined,
      },
    },
  });
});

afterAll(async () => {
  await removeMerchants();
  await getPool().end();
});

describe('a coupon with one use left', () => {
  it('discounts one of eight simultaneous free orders', async () => {
    const code = await coupon(100, 1, null);
    const results = await Promise.all(Array.from({ length: 8 }, () => checkout(code)));
    expect(results.filter((result) => result.body.data?.free)).toHaveLength(1);
    expect(await uses(code)).toEqual({ orders: 1, count: 1 });
  });

  it('is promised to one payment page at a time, and refused with a reason', async () => {
    const code = await coupon(50, 1, null);
    const results = await Promise.all(Array.from({ length: 5 }, () => checkout(code)));
    expect(results.filter((result) => result.discounted)).toHaveLength(1);
    const refused = results.find((result) => !result.discounted)!;
    expect(refused).toMatchObject({ status: 409, body: { code: 'COUPON_UNAVAILABLE' } });
  });

  it('comes back when the payment page expires', async () => {
    const code = await coupon(50, 1, null);
    const first = await checkout(code);
    await expireCheckout(first.body.data.sessionId);
    expect((await checkout(code)).discounted).toBe(true);
  });

  it('is still the shopper’s own after they press Back', async () => {
    const code = await coupon(50, 1, 1);
    const shopper = email();
    const first = await checkout(code, shopper);
    const again = await checkout(code, shopper, { previousHoldId: first.body.data.holdId });
    expect(again.discounted).toBe(true);
  });
});

describe('a limit per customer', () => {
  it('refuses the same address again, however it is capitalised', async () => {
    const code = await coupon(50, null, 1);
    const shopper = email();
    const first = await checkout(code, shopper);
    await pay(first.body.data.sessionId);
    expect(await checkout(code, shopper.toUpperCase())).toMatchObject({
      status: 409, body: { code: 'COUPON_UNAVAILABLE' },
    });
    expect((await checkout(code)).discounted).toBe(true);
  });

  it('means no limit when it is blank', async () => {
    const code = await coupon(100, null, null);
    const shopper = email();
    await checkout(code, shopper);
    expect((await checkout(code, shopper)).discounted).toBe(true);
  });
});

it('writes a paid order even when its coupon ran out meanwhile', async () => {
  const code = await coupon(50, 1, null);
  const first = await checkout(code);
  await db.query('UPDATE coupons SET usage_limit = 0 WHERE store_id = $1 AND code = $2', [storeId, code]);
  expect((await pay(first.body.data.sessionId)).orderId).toBeTruthy();
});

it('keeps a full refund when an older partial one is reported late', async () => {
  const order = await pay((await checkout(await coupon(50, null, null))).body.data.sessionId);
  const { rows } = await db.query<{ pi: string }>('SELECT stripe_payment_intent_id AS pi FROM orders WHERE id = $1', [order.orderId]);
  const charge = `ch_${randomUUID()}`;
  await recordRefund(charge, rows[0].pi, 1000, true);
  await expect(recordRefund(charge, rows[0].pi, 300, false)).resolves.toBe(order.orderId);
  const after = await db.query('SELECT payment_status, refunded_amount, status FROM orders WHERE id = $1', [order.orderId]);
  expect(after.rows[0]).toEqual({ payment_status: 'refunded', refunded_amount: '10.00', status: 'cancelled' });
});

describe('someone trying to get round a coupon’s limits', () => {
  it('counts every spelling of one inbox as one customer', async () => {
    const code = await coupon(100, null, 1);
    const inbox = `jo${randomUUID().slice(0, 8)}`;
    expect((await checkout(code, `${inbox}@gmail.com`)).discounted).toBe(true);
    for (const alias of [`${inbox}+2@gmail.com`, `j.${inbox.slice(1)}@gmail.com`, `${inbox.toUpperCase()}@googlemail.com`]) {
      expect(await checkout(code, alias)).toMatchObject({ status: 409 });
    }
    const work = await coupon(50, null, 1);
    expect((await checkout(work, `${inbox}+a@work.test`)).discounted).toBe(true);
    expect(await checkout(work, `${inbox}+b@work.test`)).toMatchObject({ status: 409 });
  });

  it('keeps people apart whose addresses only look alike', async () => {
    const code = await coupon(100, null, 1);
    const tag = randomUUID().slice(0, 8);
    expect((await checkout(code, `a.b${tag}@work.test`)).discounted).toBe(true);
    expect((await checkout(code, `ab${tag}@work.test`)).discounted).toBe(true);
    expect((await checkout(code, `ab${tag}@gmail.com`)).discounted).toBe(true);
  });

  it('lets one address tie up only two of a limited coupon’s uses, for well under an hour', async () => {
    const code = await coupon(50, 5, null);
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await checkout(code, email(), {}, '10.9.9.9'));
    expect(results.map((result) => result.status)).toEqual([200, 200, 409, 409]);
    expect((await checkout(code)).discounted).toBe(true);
    const { rows } = await db.query<{ minutes: number }>(
      `SELECT max(extract(epoch FROM expires_at - now()) / 60)::int AS minutes FROM coupon_reservations r
         JOIN coupons c ON c.id = r.coupon_id WHERE c.code = $1`, [code]);
    expect(rows[0].minutes).toBeLessThanOrEqual(45);
  });
});
