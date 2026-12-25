/** What the intro offer creates in Stripe, and which existing objects it refuses to charge with. */

import type Stripe from 'stripe';
import { DEFAULT_INTRO_COUPON_ID } from '../../billing/intro-offer';
import { ensurePlatformPlan, introCheckoutItems } from '../prices';

const PLAN_PRICE = { id: 'price_plan', product: 'prod_plan', unit_amount: 1999, currency: 'usd', recurring: {} };
const INTRO_PRICE = { id: 'price_intro', product: 'prod_intro', unit_amount: 100, currency: 'usd', recurring: null };
const COUPON = {
  id: DEFAULT_INTRO_COUPON_ID,
  percent_off: 100,
  duration: 'repeating',
  duration_in_months: 3,
  applies_to: { products: ['prod_plan'] },
};

/** A Stripe account holding the plan, plus whichever intro objects a case gives it. */
function account({ introPrice, coupon }: { introPrice?: object; coupon?: object } = {}) {
  const pricesCreate = jest.fn<(params: Stripe.PriceCreateParams) => Promise<object>>().mockResolvedValue(INTRO_PRICE);
  const couponsCreate = jest.fn<(params: Stripe.CouponCreateParams) => Promise<object>>().mockResolvedValue(COUPON);
  const stripe = {
    prices: {
      list: async ({ lookup_keys: [key] }: { lookup_keys: string[] }) => ({
        data: key === 'rebelshops_standard_monthly' ? [PLAN_PRICE] : introPrice ? [introPrice] : [],
      }),
      create: pricesCreate,
    },
    coupons: {
      retrieve: async () => {
        if (!coupon) throw Object.assign(new Error('missing'), { code: 'resource_missing' });
        return coupon;
      },
      create: couponsCreate,
    },
  } as unknown as Stripe;
  return { stripe, pricesCreate, couponsCreate };
}

it('creates a one-time $1 and a coupon that frees only the plan', async () => {
  const { stripe, pricesCreate, couponsCreate } = account();
  const plan = await ensurePlatformPlan(stripe);

  const price = pricesCreate.mock.calls[0][0];
  expect(price).toMatchObject({ unit_amount: 100, currency: 'usd' });
  expect(price.recurring).toBeUndefined();
  // Sharing the plan's product would let the coupon discount the $1 too.
  expect(price.product).toBeUndefined();
  expect(couponsCreate.mock.calls[0][0]).toMatchObject({
    percent_off: 100,
    duration: 'repeating',
    duration_in_months: 3,
    applies_to: { products: ['prod_plan'] },
  });

  expect(introCheckoutItems(plan)).toEqual({
    line_items: [{ price: 'price_plan', quantity: 1 }, { price: 'price_intro', quantity: 1 }],
    discounts: [{ coupon: DEFAULT_INTRO_COUPON_ID }],
  });
});

it('reuses what is already there', async () => {
  const { stripe, pricesCreate, couponsCreate } = account({ introPrice: INTRO_PRICE, coupon: COUPON });
  await ensurePlatformPlan(stripe);
  expect(pricesCreate).not.toHaveBeenCalled();
  expect(couponsCreate).not.toHaveBeenCalled();
});

it.each([
  ['the old $18.99-off coupon', { coupon: { ...COUPON, percent_off: null, amount_off: 1899 } }],
  ['a coupon that discounts everything', { coupon: { ...COUPON, applies_to: undefined } }],
  ['a different intro price', { introPrice: { ...INTRO_PRICE, unit_amount: 300 } }],
  ['a recurring intro price', { introPrice: { ...INTRO_PRICE, recurring: { interval: 'month' } } }],
  ['an intro price on the plan’s product', { introPrice: { ...INTRO_PRICE, product: 'prod_plan' } }],
])('refuses %s', async (_name, objects) => {
  const { stripe } = account({ introPrice: INTRO_PRICE, coupon: COUPON, ...objects });
  await expect(ensurePlatformPlan(stripe)).rejects.toThrow(/does not match the RebelShops intro offer/);
});
