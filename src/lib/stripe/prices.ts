/**
 * Resolution and idempotent provisioning of the Stripe Prices and Coupon that implement the
 * "$1 for 3 months, then $19.99/month" offer.
 *
 * Nothing here hardcodes an object ID that only exists in one account. Every lookup follows the
 * same order:
 *
 *   1. an explicit environment variable (`STRIPE_PLATFORM_PRICE_ID`, `STRIPE_INTRO_COUPON_ID`)
 *   2. discovery by `lookup_key` (prices) or by well-known id (coupons)
 *   3. creation, using the catalogue in `products.ts` as the specification
 *
 * Step 3 is what `ensurePlatformPlan()` is for: run it once against a fresh Stripe account and the
 * plan exists; run it a thousand times and nothing duplicates.
 */

import type Stripe from 'stripe';
import { getStripe } from './client';
import { PLATFORM_PLAN, ensurePlatformProduct } from './products';
import { resolveIntroCouponId } from '../billing/intro-offer';

/** The resolved Stripe object IDs that make the plan work. */
export interface PlatformPlanObjects {
  readonly productId: string;
  readonly priceId: string;
  readonly introPriceId: string;
  readonly introCouponId: string;
  /** Undiscounted recurring amount in cents, read back from Stripe when available. */
  readonly listAmountCents: number;
  /** What the whole intro window costs, charged once at checkout, in cents. */
  readonly introTotalCents: number;
  readonly introMonths: number;
  readonly currency: string;
}

/**
 * Find the recurring platform Price without creating anything.
 *
 * @param stripe - Optional Stripe client.
 * @returns The Price, or `null` when it has not been provisioned yet.
 */
export async function findPlatformPrice(
  stripe: Stripe = getStripe('findPlatformPrice')
): Promise<Stripe.Price | null> {
  const configuredId = process.env.STRIPE_PLATFORM_PRICE_ID?.trim();
  if (configuredId) {
    return await stripe.prices.retrieve(configuredId);
  }

  const byLookupKey = await stripe.prices.list({
    lookup_keys: [PLATFORM_PLAN.priceLookupKey],
    active: true,
    limit: 1,
  });

  return byLookupKey.data[0] ?? null;
}

/**
 * Find or create the recurring $19.99/month Price.
 *
 * @param stripe - Optional Stripe client.
 * @returns The Stripe Price.
 */
export async function ensurePlatformPrice(
  stripe: Stripe = getStripe('ensurePlatformPrice')
): Promise<Stripe.Price> {
  const existing = await findPlatformPrice(stripe);
  if (existing) {
    return existing;
  }

  const product = await ensurePlatformProduct(stripe);

  return await stripe.prices.create({
    product: product.id,
    currency: PLATFORM_PLAN.currency,
    unit_amount: PLATFORM_PLAN.listAmountCents,
    recurring: { interval: 'month' },
    lookup_key: PLATFORM_PLAN.priceLookupKey,
    metadata: {
      plan_key: PLATFORM_PLAN.key,
      managed_by: 'rebelshops',
    },
  });
}

/**
 * Find the intro Coupon without creating anything.
 *
 * @param stripe - Optional Stripe client.
 * @returns The Coupon, or `null` when it does not exist.
 */
export async function findIntroCoupon(
  stripe: Stripe = getStripe('findIntroCoupon')
): Promise<Stripe.Coupon | null> {
  try {
    // Stripe leaves `applies_to` out unless asked.
    return await stripe.coupons.retrieve(resolveIntroCouponId(), { expand: ['applies_to'] });
  } catch (error) {
    if (isResourceMissing(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Find or create the one-time Price that charges for the whole intro window.
 *
 * It has a Product of its own. On the plan's Product, the intro coupon would discount it to nothing.
 *
 * @param planProductId - The plan's Product, which this Price must not share.
 * @param stripe - Optional Stripe client.
 * @returns The Stripe Price.
 * @throws Error when an existing price with the lookup key would charge something else.
 */
export async function ensureIntroPrice(
  planProductId: string,
  stripe: Stripe = getStripe('ensureIntroPrice')
): Promise<Stripe.Price> {
  const found = await stripe.prices.list({
    lookup_keys: [PLATFORM_PLAN.introPriceLookupKey],
    active: true,
    limit: 1,
  });
  const existing = found.data[0];

  if (existing) {
    if (
      existing.unit_amount !== PLATFORM_PLAN.introTotalCents ||
      existing.currency !== PLATFORM_PLAN.currency ||
      existing.recurring ||
      productIdOf(existing) === planProductId
    ) {
      throw new Error(
        `Stripe price ${existing.id} does not match the RebelShops intro offer (expected a one-time ` +
          `${PLATFORM_PLAN.introTotalCents} ${PLATFORM_PLAN.currency} on its own product). Move the ` +
          `lookup key ${PLATFORM_PLAN.introPriceLookupKey} to a correct price.`
      );
    }
    return existing;
  }

  return await stripe.prices.create({
    currency: PLATFORM_PLAN.currency,
    unit_amount: PLATFORM_PLAN.introTotalCents,
    lookup_key: PLATFORM_PLAN.introPriceLookupKey,
    product_data: { name: `${PLATFORM_PLAN.name}: first ${PLATFORM_PLAN.introMonths} months` },
    metadata: { plan_key: PLATFORM_PLAN.key, managed_by: 'rebelshops' },
  });
}

/**
 * Find or create the Coupon that makes the plan free for the first three invoices.
 *
 * A coupon's economics cannot be edited after creation, so one that disagrees with the catalogue
 * throws rather than silently charging the wrong amount.
 *
 * @param planProductId - The only Product the coupon may discount.
 * @param stripe - Optional Stripe client.
 * @returns The Stripe Coupon.
 * @throws Error when an existing coupon with the same id has different economics.
 */
export async function ensureIntroCoupon(
  planProductId: string,
  stripe: Stripe = getStripe('ensureIntroCoupon')
): Promise<Stripe.Coupon> {
  const existing = await findIntroCoupon(stripe);
  if (existing) {
    const products = existing.applies_to?.products ?? [];
    const matches =
      existing.percent_off === 100 &&
      existing.duration === 'repeating' &&
      existing.duration_in_months === PLATFORM_PLAN.introMonths &&
      products.length === 1 &&
      products[0] === planProductId;

    if (!matches) {
      throw new Error(
        `Stripe coupon ${existing.id} does not match the RebelShops intro offer (expected 100% off ` +
          `${planProductId} only, repeating for ${PLATFORM_PLAN.introMonths} months). Coupons are ` +
          'immutable - create a new one and set STRIPE_INTRO_COUPON_ID.'
      );
    }

    return existing;
  }

  return await stripe.coupons.create({
    id: resolveIntroCouponId(),
    name: `First ${PLATFORM_PLAN.introMonths} months`,
    percent_off: 100,
    duration: 'repeating',
    duration_in_months: PLATFORM_PLAN.introMonths,
    applies_to: { products: [planProductId] },
    metadata: { plan_key: PLATFORM_PLAN.key, managed_by: 'rebelshops' },
  });
}

/**
 * Idempotently provision (or simply resolve) every Stripe object the platform plan needs.
 *
 * Safe to call on every checkout: three cheap API reads in the steady state.
 *
 * @param stripe - Optional Stripe client.
 * @returns The resolved {@link PlatformPlanObjects}.
 */
export async function ensurePlatformPlan(
  stripe: Stripe = getStripe('ensurePlatformPlan')
): Promise<PlatformPlanObjects> {
  const price = await ensurePlatformPrice(stripe);
  const productId = productIdOf(price);
  const introPrice = await ensureIntroPrice(productId, stripe);
  const coupon = await ensureIntroCoupon(productId, stripe);

  return {
    productId,
    priceId: price.id,
    introPriceId: introPrice.id,
    introCouponId: coupon.id,
    listAmountCents: price.unit_amount ?? PLATFORM_PLAN.listAmountCents,
    introTotalCents: PLATFORM_PLAN.introTotalCents,
    introMonths: PLATFORM_PLAN.introMonths,
    currency: price.currency ?? PLATFORM_PLAN.currency,
  };
}

/**
 * What Checkout sells a merchant taking the intro offer.
 *
 * The charge and the coupon only make sense together: the coupon alone is three free months, and the
 * charge alone is $20.99.
 *
 * @param plan - The resolved plan objects.
 * @returns The line items and the discount for the Checkout Session.
 */
export function introCheckoutItems(
  plan: PlatformPlanObjects
): Required<Pick<Stripe.Checkout.SessionCreateParams, 'line_items' | 'discounts'>> {
  return {
    line_items: [
      { price: plan.priceId, quantity: 1 },
      { price: plan.introPriceId, quantity: 1 },
    ],
    discounts: [{ coupon: plan.introCouponId }],
  };
}

/**
 * The id of a Price's Product, expanded or not.
 *
 * @param price - The Stripe Price.
 * @returns The Product id.
 */
function productIdOf(price: Stripe.Price): string {
  return typeof price.product === 'string' ? price.product : price.product.id;
}

/**
 * Narrow an unknown Stripe error to "the object does not exist".
 *
 * @param error - The thrown value.
 * @returns `true` for Stripe `resource_missing` errors.
 */
function isResourceMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { code?: string; statusCode?: number; type?: string };
  return candidate.code === 'resource_missing' || candidate.statusCode === 404;
}
