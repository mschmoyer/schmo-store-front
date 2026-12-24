/**
 * @jest-environment node
 */

/**
 * Who a storefront checkout charges.
 *
 * A store without a connected Stripe account used to be charged into RebelShops' own. These pin that
 * no session is created unless the money settles to the merchant.
 */
jest.mock('../../../../../lib/database/connection', () => ({
  db: { query: jest.fn(), transaction: jest.fn() },
}));
jest.mock('../../../../../lib/auth/public-limit', () => ({ limitByIp: jest.fn(async () => null) }));
jest.mock('../../../../../lib/billing/cart', () => ({ repriceCart: jest.fn() }));
// Holding stock is locks and constraints; `variants.db.test.ts` runs it on a real database.
jest.mock('../../../../../lib/billing/reservations', () => ({
  ...jest.requireActual<object>('../../../../../lib/billing/reservations'),
  hasTooManyHolds: async () => false,
  CHECKOUT_LIFETIME_SECONDS: 3600,
  holdStock: jest.fn(async () => []),
  attachHoldToSession: jest.fn(),
  releaseHold: jest.fn(),
  abandonHold: jest.fn(),
}));
jest.mock('../../../../../lib/billing/orders', () => ({ createPaidOrder: jest.fn() }));
jest.mock('../../../../../lib/services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));
jest.mock('../../../../../lib/billing/payment-accounts', () => ({
  getPaymentAccountForStore: jest.fn(),
  computeApplicationFeeCents: jest.fn(() => 0),
}));
jest.mock('../../../../../lib/stripe/client', () => ({
  getStripe: jest.fn(),
  getAppBaseUrl: () => 'https://shop.test',
  isStripeConfigured: jest.fn(() => true),
  StripeNotConfiguredError: class extends Error {},
}));

import { NextRequest } from 'next/server';
import { repriceCart } from '@/lib/billing/cart';
import { createPaidOrder } from '@/lib/billing/orders';
import { getPaymentAccountForStore } from '@/lib/billing/payment-accounts';
import { db } from '@/lib/database/connection';
import { getStripe } from '@/lib/stripe/client';
import { POST } from '../route';

type Mock = ReturnType<typeof jest.fn>;
const createSession = jest.fn() as unknown as Mock;

/** A re-priced one-item cart costing `cents`. */
function pricedCart(cents: number) {
  return {
    items: [
      {
        productId: 'p1', sku: 'S1', name: 'Mug', quantity: 1,
        unitPriceCents: cents, lineTotalCents: cents, imageUrl: null,
      },
    ],
    rejected: [],
    coupon: null,
    currency: 'USD',
    shippingMethod: 'standard',
    totals: { subtotalCents: cents, discountCents: 0, shippingCents: 0, taxCents: 0, totalCents: cents },
  };
}

/** Submit a valid checkout. */
function checkout() {
  return POST(
    new NextRequest('https://shop.test/api/checkout/session', {
      method: 'POST',
      body: JSON.stringify({
        storeSlug: 'mugs',
        items: [{ product_id: 'p1', quantity: 1 }],
        customer: { firstName: 'A', lastName: 'B', email: 'a@example.com' },
        shippingAddress: { addressLine1: '1 St', city: 'Austin', state: 'TX', postalCode: '78701' },
      }),
    })
  );
}

describe('POST /api/checkout/session — settlement', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (db.query as unknown as Mock).mockResolvedValue({
      rows: [{ id: 'store-1', store_name: 'Mugs', store_slug: 'mugs', currency: 'USD' }],
    });
    (db.transaction as unknown as Mock).mockImplementation(async (work: (tx: typeof db) => unknown) => work(db));
    (repriceCart as unknown as Mock).mockResolvedValue(pricedCart(2000));
    createSession.mockResolvedValue({ id: 'cs_1', url: 'https://stripe.test/cs_1', expires_at: 1 });
    (getStripe as unknown as Mock).mockReturnValue({ checkout: { sessions: { create: createSession } } });
  });

  it.each([
    ['no account', null],
    ['an account that cannot take charges yet', { stripeAccountId: 'acct_1', chargesEnabled: false }],
  ])('refuses a paid cart for a store with %s, without calling Stripe', async (_label, account) => {
    (getPaymentAccountForStore as unknown as Mock).mockResolvedValue(account);

    const response = await checkout();

    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('PAYMENTS_NOT_CONNECTED');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('settles to the merchant when the account is ready', async () => {
    (getPaymentAccountForStore as unknown as Mock).mockResolvedValue({
      stripeAccountId: 'acct_1', chargesEnabled: true, applicationFeeBps: 0,
    });

    expect((await checkout()).status).toBe(200);
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_intent_data: expect.objectContaining({
          on_behalf_of: 'acct_1',
          transfer_data: { destination: 'acct_1' },
        }),
      })
    );
  });

  it('still places a free order for an unconnected store', async () => {
    (getPaymentAccountForStore as unknown as Mock).mockResolvedValue(null);
    (repriceCart as unknown as Mock).mockResolvedValue(pricedCart(0));
    (createPaidOrder as unknown as Mock).mockResolvedValue({ alreadyExisted: true, orderNumber: '1' });

    const json = await (await checkout()).json();

    expect(json.data).toMatchObject({ free: true, settlement: 'free' });
    expect(createSession).not.toHaveBeenCalled();
  });
});
