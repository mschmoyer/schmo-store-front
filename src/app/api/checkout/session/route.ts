/**
 * POST /api/checkout/session
 *
 * Storefront checkout (flow B). Builds a Stripe Checkout Session for a shopper's cart.
 *
 * Trust model: the request supplies product identities, quantities, a coupon code, a shipping
 * method and contact details. **Every money value is computed on the server** from the variant each
 * line resolves to; a `price` field in the request body is ignored. Stock is validated and then held
 * (`billing/reservations.ts`) for as long as the session can be paid, and the amount Stripe will
 * charge is asserted to equal the server total before the session is created.
 *
 * Connect: the PaymentIntent is created with `on_behalf_of` and `transfer_data.destination` so funds
 * settle to the merchant. A store without a connected account that can take charges is refused; it
 * must never fall back to charging RebelShops' own account.
 *
 * Free orders: when the server-priced total comes out at zero - a $0 product, or a coupon that
 * covers the cart with free shipping - there is nothing to charge, so Stripe is not involved at
 * all. The order is written here, synchronously, and the shopper goes straight to the confirmation
 * page. This path deliberately does not care whether the store has connected a payment account:
 * refusing a giveaway because nobody wired up card processing is a bug, not a safeguard.
 */

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { limitByIp } from '@/lib/auth/public-limit';
import { db } from '@/lib/database/connection';
import { PUBLIC_STORE_SQL } from '@/lib/database/public-store';
import { repriceCart } from '@/lib/billing/cart';
import {
  assertStripeAmountMatches,
  buildStripeLineItems,
  resolveShippingOption,
} from '@/lib/billing/cart-pricing';
import { COUPON_CHECKOUT_SECONDS, CouponUnavailableError } from '@/lib/billing/coupon-holds';
import { centsToDecimalString } from '@/lib/billing/money';
import { createPaidOrder } from '@/lib/billing/orders';
import { resolvePaymentReadiness } from '@/lib/billing/payment-readiness';
import { withLiveThumbnails } from '@/lib/media/references';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import {
  computeApplicationFeeCents,
  getPaymentAccountForStore,
} from '@/lib/billing/payment-accounts';
import {
  CHECKOUT_LIFETIME_SECONDS,
  MAX_ITEMS_PER_ORDER,
  MAX_UNITS_PER_ITEM,
  abandonHold,
  attachHoldToSession,
  clientKey,
  hasTooManyHolds,
  holdStock,
  releaseHold,
} from '@/lib/billing/reservations';
import { sourceOf } from '@/lib/auth/events';
import type {
  CartTotals,
  CheckoutCustomerDetails,
  CheckoutShippingAddress,
  ClientCartItem,
  PricedCart,
  PricedLineItem,
  RejectedLineItem,
} from '@/lib/billing/types';
import { StripeNotConfiguredError, getAppBaseUrl, getStripe, isStripeConfigured } from '@/lib/stripe/client';
import { createOneTimeDiscountCoupon } from '@/lib/stripe/discounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Shape of the request body. Money fields are deliberately absent. */
interface CheckoutSessionRequest {
  storeSlug?: string;
  storeId?: string;
  items?: ClientCartItem[];
  couponCode?: string | null;
  shippingMethod?: string | null;
  customer?: Partial<CheckoutCustomerDetails>;
  shippingAddress?: Partial<CheckoutShippingAddress>;
  /** From an earlier attempt in this browser that was not paid. */
  previousHoldId?: string | null;
}

/** Minimum amount Stripe will accept for a USD card charge. */
const STRIPE_MINIMUM_CHARGE_CENTS = 50;

/**
 * Validate the contact and shipping details supplied by the shopper.
 *
 * @param body - The parsed request body.
 * @returns Field-level errors keyed by field name; empty when valid.
 */
function validateDetails(body: CheckoutSessionRequest): Record<string, string> {
  const errors: Record<string, string> = {};
  const customer = body.customer ?? {};
  const address = body.shippingAddress ?? {};

  if (!customer.firstName?.trim()) errors.firstName = 'First name is required';
  if (!customer.lastName?.trim()) errors.lastName = 'Last name is required';
  if (!customer.email?.trim()) {
    errors.email = 'Email is required';
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim())) {
    errors.email = 'Enter a valid email address';
  }
  if (!address.addressLine1?.trim()) errors.addressLine1 = 'Street address is required';
  if (!address.city?.trim()) errors.city = 'City is required';
  if (!address.state?.trim()) errors.state = 'State is required';
  if (!address.postalCode?.trim()) errors.postalCode = 'ZIP code is required';

  return errors;
}

/**
 * Load the public store record the cart belongs to.
 *
 * @param body - The parsed request body.
 * @returns The store, or `null` when it does not exist or is not public.
 */
async function loadStore(
  body: CheckoutSessionRequest
): Promise<{ id: string; store_name: string; store_slug: string; currency: string } | null> {
  const identifier = body.storeId ?? body.storeSlug;
  if (!identifier) {
    return null;
  }

  const result = await db.query<{
    id: string;
    store_name: string;
    store_slug: string;
    currency: string;
  }>(
    `SELECT id, store_name, store_slug, COALESCE(currency, 'USD') AS currency
       FROM stores
      WHERE (id::text = $1 OR store_slug = $1)
        AND ${PUBLIC_STORE_SQL}
      LIMIT 1`,
    [identifier]
  );

  return result.rows[0] ?? null;
}

/** Everything needed to persist the server-priced snapshot of a checkout. */
interface PersistSessionInput {
  readonly storeId: string;
  readonly sessionId: string;
  readonly paymentIntentId: string | null;
  readonly connectedAccountId: string | null;
  readonly priced: PricedCart;
  readonly customer: CheckoutCustomerDetails;
  readonly shippingAddress: CheckoutShippingAddress;
  readonly shippingMethodId: string;
  readonly expiresAtSeconds: number;
  /** The stock hold this session pays for. */
  readonly holdId: string;
}

/**
 * Persist the server-priced cart the order will be built from.
 *
 * Written for both the Stripe path (where the webhook later reads this row) and the free-order
 * path (where the order is written immediately afterwards), so the two flows leave identical
 * records behind and the confirmation endpoint needs no special case.
 *
 * Images are checked and locked in the same transaction, so the snapshot never records one that has
 * just been deleted. From then on the snapshot itself keeps them from being deleted.
 *
 * @param input - The priced snapshot and the identifiers it belongs to.
 * @returns The items as recorded, which is what the order should be built from.
 */
async function persistCheckoutSession(input: PersistSessionInput): Promise<PricedLineItem[]> {
  // One transaction, so the webhook never finds a session without the hold that goes with it.
  return db.transaction(async (tx) => {
    const live = await withLiveThumbnails(tx, input.priced.items);
    await insertCheckoutSession(tx, input, live);
    await attachHoldToSession(
      tx,
      input.storeId,
      input.holdId,
      input.sessionId,
      input.expiresAtSeconds
    );
    return live;
  });
}

/**
 * Insert the `checkout_sessions` row for {@link persistCheckoutSession}.
 *
 * @param on - The pool, or the transaction holding the images.
 * @param input - The priced snapshot and the identifiers it belongs to.
 * @param items - The items to record.
 * @returns Nothing.
 */
async function insertCheckoutSession(
  on: Pick<typeof db, 'query'>,
  input: PersistSessionInput,
  items: readonly PricedLineItem[]
): Promise<void> {
  const { priced } = input;

  await on.query(
    `INSERT INTO checkout_sessions (
        store_id, stripe_checkout_session_id, stripe_payment_intent_id, connected_account_id,
        status, currency, subtotal, discount_amount, shipping_amount, tax_amount, total_amount,
        coupon_id, coupon_code, customer_email, customer, shipping_address, shipping_method,
        line_items, expires_at
     ) VALUES (
        $1, $2, $3, $4,
        'open', $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16,
        $17, to_timestamp($18)
     )
     ON CONFLICT (stripe_checkout_session_id) DO NOTHING`,
    [
      input.storeId,
      input.sessionId,
      input.paymentIntentId,
      input.connectedAccountId,
      priced.currency,
      centsToDecimalString(priced.totals.subtotalCents),
      centsToDecimalString(priced.totals.discountCents),
      centsToDecimalString(priced.totals.shippingCents),
      centsToDecimalString(priced.totals.taxCents),
      centsToDecimalString(priced.totals.totalCents),
      priced.coupon?.couponId ?? null,
      priced.coupon?.code ?? null,
      input.customer.email,
      JSON.stringify(input.customer),
      JSON.stringify(input.shippingAddress),
      input.shippingMethodId,
      JSON.stringify(items),
      input.expiresAtSeconds,
    ]
  );
}

/**
 * Shape the totals block returned to the browser.
 *
 * @param totals - Server-computed totals.
 * @returns The same numbers, as a plain JSON object.
 */
function totalsPayload(totals: CartTotals): Record<string, number> {
  return {
    subtotalCents: totals.subtotalCents,
    discountCents: totals.discountCents,
    shippingCents: totals.shippingCents,
    taxCents: totals.taxCents,
    totalCents: totals.totalCents,
  };
}

/**
 * The reply for a cart that cannot be bought as it stands.
 *
 * @param rejected - The lines, each saying why.
 * @returns A 409 the checkout page knows how to show.
 */
function cartChanged(rejected: readonly RejectedLineItem[]): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: 'Some items in your cart are no longer available',
      code: 'CART_CHANGED',
      rejected,
    },
    { status: 409 }
  );
}

/**
 * Whether a value is a UUID, and so safe to compare with one in SQL.
 *
 * @param value - Anything the client sent.
 * @returns True for a UUID string.
 */
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Create a storefront Stripe Checkout Session.
 *
 * @param request - The inbound request.
 * @returns JSON containing the Checkout Session `url`, or a structured error.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: CheckoutSessionRequest;

  try {
    body = (await request.json()) as CheckoutSessionRequest;
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid JSON body' },
      { status: 400 }
    );
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return NextResponse.json(
      { success: false, error: 'Your cart is empty' },
      { status: 400 }
    );
  }

  const fieldErrors = validateDetails(body);
  if (Object.keys(fieldErrors).length > 0) {
    return NextResponse.json(
      { success: false, error: 'Please complete the required fields', fieldErrors },
      { status: 400 }
    );
  }

  let held: { storeId: string; holdId: string } | null = null;

  try {
    const limited = await limitByIp(request, 'checkout', 40);
    if (limited) return limited;

    const store = await loadStore(body);
    if (!store) {
      return NextResponse.json(
        { success: false, error: 'Store not found' },
        { status: 404 }
      );
    }

    const customer: CheckoutCustomerDetails = {
      firstName: body.customer!.firstName!.trim(),
      lastName: body.customer!.lastName!.trim(),
      email: body.customer!.email!.trim(),
      phone: body.customer?.phone?.trim() ?? '',
    };

    const shippingAddress: CheckoutShippingAddress = {
      addressLine1: body.shippingAddress!.addressLine1!.trim(),
      addressLine2: body.shippingAddress?.addressLine2?.trim() || undefined,
      city: body.shippingAddress!.city!.trim(),
      state: body.shippingAddress!.state!.trim(),
      postalCode: body.shippingAddress!.postalCode!.trim(),
      country: (body.shippingAddress?.country || 'US').trim().toUpperCase().slice(0, 2),
    };

    // Coming back from the payment page and trying again: close the old attempt, so the shopper is
    // not refused the unit they are themselves holding.
    const previousHoldId = isUuid(body.previousHoldId) ? body.previousHoldId : null;
    if (previousHoldId && isStripeConfigured()) {
      await abandonHold(store.id, previousHoldId, (sessionId) =>
        getStripe('storefront checkout').checkout.sessions.expire(sessionId)
      );
    }

    // ---- Server-side re-pricing. Nothing below trusts a client money value. ----
    const priced = await repriceCart({
      storeId: store.id,
      items: body.items,
      couponCode: body.couponCode ?? null,
      shippingMethod: body.shippingMethod ?? null,
      destination: {
        state: shippingAddress.state,
        postalCode: shippingAddress.postalCode,
        country: shippingAddress.country,
      },
      currency: store.currency,
    });

    if (priced.items.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: 'None of the items in your cart are available',
          rejected: priced.rejected,
        },
        { status: 409 }
      );
    }

    if (priced.rejected.length > 0) {
      return cartChanged(priced.rejected);
    }

    // The page showed a discount. Charging the full price without saying so is not what was agreed.
    if (body.couponCode?.trim() && !priced.coupon) {
      throw new CouponUnavailableError('That coupon no longer applies to your cart.');
    }

    const units = new Map<string, number>();
    for (const item of priced.items) {
      const id = item.variantId ?? item.productId;
      units.set(id, (units.get(id) ?? 0) + item.quantity);
    }
    if (units.size > MAX_ITEMS_PER_ORDER || Math.max(...units.values()) > MAX_UNITS_PER_ITEM) {
      return NextResponse.json(
        {
          success: false,
          error: `One order can have up to ${MAX_UNITS_PER_ITEM} of an item and ${MAX_ITEMS_PER_ORDER} different items. Contact the store for more.`,
          code: 'ORDER_TOO_LARGE',
        },
        { status: 400 }
      );
    }

    const client = clientKey(sourceOf(request.headers).ip);
    if (await hasTooManyHolds(store.id, client)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Several checkouts from your network are still open. Finish one of them, or try again in an hour.',
          code: 'TOO_MANY_CHECKOUTS',
        },
        { status: 429 }
      );
    }

    const shippingOption = resolveShippingOption(priced.shippingMethod);
    const holdId = randomUUID();
    held = { storeId: store.id, holdId };
    const coupon = priced.coupon ? { couponId: priced.coupon.couponId, email: customer.email } : null;
    const lifetimeSeconds = coupon ? COUPON_CHECKOUT_SECONDS : CHECKOUT_LIFETIME_SECONDS;

    // ---- Free order: nothing to charge, so nothing to ask Stripe. ----
    if (priced.totals.totalCents === 0) {
      const sessionId = `free_${randomUUID().replace(/-/g, '')}`;
      const expiresAtSeconds = Math.floor(Date.now() / 1000) + lifetimeSeconds;

      // Nobody has paid yet, so a shortage here is refused rather than recorded.
      const short = await holdStock({
        storeId: store.id,
        holdId,
        items: priced.items,
        sessionExpiresAtSeconds: expiresAtSeconds,
        client,
        coupon,
      });
      if (short.length > 0) return cartChanged(short);

      const items = await persistCheckoutSession({
        storeId: store.id,
        sessionId,
        paymentIntentId: null,
        connectedAccountId: null,
        priced,
        customer,
        shippingAddress,
        shippingMethodId: shippingOption.id,
        expiresAtSeconds,
        holdId,
      });

      // Writes the order, its items, the inventory movement and the coupon usage in one
      // transaction, and flips the session row above to `completed`.
      const order = await createPaidOrder({
        storeId: store.id,
        items,
        totals: priced.totals,
        currency: priced.currency,
        customer,
        shippingAddress,
        shippingMethod: shippingOption.id,
        couponId: priced.coupon?.couponId ?? null,
        stripeCheckoutSessionId: sessionId,
        stripePaymentIntentId: null,
        stripeAccountId: null,
        amountCapturedCents: 0,
        applicationFeeCents: null,
        paymentMethod: 'free',
        paymentProvider: 'none',
      });

      // The free order may have enqueued its ShipStation push; drain this store's queue after the
      // shopper has their confirmation rather than waiting for the next visit or the daily cron.
      if (!order.alreadyExisted) {
        scheduleStoreDrain(store.id);
      }

      return NextResponse.json({
        success: true,
        data: {
          sessionId,
          // Relative on purpose: the shopper is already on the storefront, and the Stripe
          // redirect URLs have to be absolute only because Stripe is doing the redirecting.
          url: `/store/${store.store_slug}/order-success?session_id=${sessionId}`,
          settlement: 'free',
          free: true,
          orderNumber: order.orderNumber,
          totals: totalsPayload(priced.totals),
          coupon: priced.coupon
            ? { code: priced.coupon.code, discountCents: priced.coupon.discountCents }
            : null,
        },
      });
    }

    // ---- Everything below is a real charge, so there has to be a merchant account to settle to. ----
    const payments = resolvePaymentReadiness(
      isStripeConfigured(),
      await getPaymentAccountForStore(store.id)
    );
    if (!payments.ready) {
      return NextResponse.json(
        {
          success: false,
          error: 'This store cannot accept payments yet',
          code: payments.code,
          message:
            'This store has not finished setting up payments, so nothing was charged. Contact the store directly.',
        },
        { status: 503 }
      );
    }

    if (priced.totals.totalCents < STRIPE_MINIMUM_CHARGE_CENTS) {
      return NextResponse.json(
        {
          success: false,
          error: `Order total must be at least $${(STRIPE_MINIMUM_CHARGE_CENTS / 100).toFixed(2)}`,
          code: 'AMOUNT_TOO_SMALL',
        },
        { status: 400 }
      );
    }

    const stripe = getStripe('storefront checkout');
    const currency = priced.currency.toLowerCase();
    const lineItems = buildStripeLineItems(priced.items, priced.totals, currency);
    assertStripeAmountMatches(lineItems, priced.totals);

    // ---- Connect routing ----
    const { account } = payments;
    const applicationFeeCents = computeApplicationFeeCents(
      priced.totals.totalCents,
      account.applicationFeeBps
    );

    const paymentIntentData: Stripe.Checkout.SessionCreateParams.PaymentIntentData = {
      description: `${store.store_name} order`,
      metadata: {
        flow: 'storefront_order',
        store_id: store.id,
        store_slug: store.store_slug,
      },
      on_behalf_of: account.stripeAccountId,
      transfer_data: { destination: account.stripeAccountId },
      ...(applicationFeeCents > 0 ? { application_fee_amount: applicationFeeCents } : {}),
    };

    // Held before Stripe is asked for anything, and until the session it returns can no longer be
    // paid. Two shoppers after the last one: the second is told now, not after paying.
    const expiresAtSeconds = Math.floor(Date.now() / 1000) + lifetimeSeconds;
    const short = await holdStock({
      storeId: store.id,
      holdId,
      items: priced.items,
      sessionExpiresAtSeconds: expiresAtSeconds,
      client,
      coupon,
    });
    if (short.length > 0) return cartChanged(short);

    // A storefront coupon lives in our database, so it becomes a single-use Stripe coupon here.
    const discounts: Stripe.Checkout.SessionCreateParams.Discount[] = [];
    if (priced.coupon && priced.totals.discountCents > 0) {
      const stripeCoupon = await createOneTimeDiscountCoupon(
        priced.totals.discountCents,
        currency,
        {
          storeId: store.id,
          couponCode: priced.coupon.code,
          couponId: priced.coupon.couponId,
        },
        stripe
      );
      discounts.push({ coupon: stripeCoupon.id });
    }

    const baseUrl = getAppBaseUrl();

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: lineItems,
      ...(discounts.length > 0 ? { discounts } : {}),
      customer_email: customer.email,
      payment_intent_data: paymentIntentData,
      client_reference_id: store.id,
      metadata: {
        flow: 'storefront_order',
        store_id: store.id,
        store_slug: store.store_slug,
      },
      success_url: `${baseUrl}/store/${store.store_slug}/order-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/store/${store.store_slug}/checkout?checkout=cancelled`,
      // Stripe requires at least 30 minutes; 60 leaves room for a slow shopper without letting a
      // stale cart snapshot linger for a day.
      expires_at: expiresAtSeconds,
    });

    // Persist the server-priced snapshot the webhook will turn into an order.
    await persistCheckoutSession({
      storeId: store.id,
      sessionId: session.id,
      paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
      connectedAccountId: account.stripeAccountId,
      priced,
      customer,
      shippingAddress,
      shippingMethodId: shippingOption.id,
      expiresAtSeconds: session.expires_at ?? expiresAtSeconds,
      holdId,
    });

    if (!session.url) {
      throw new Error('Stripe returned a Checkout Session without a redirect URL');
    }

    return NextResponse.json({
      success: true,
      data: {
        sessionId: session.id,
        url: session.url,
        settlement: 'connected_account',
        free: false,
        // Remembered by the browser and sent back if the shopper starts over.
        holdId,
        totals: totalsPayload(priced.totals),
        coupon: priced.coupon
          ? { code: priced.coupon.code, discountCents: priced.coupon.discountCents }
          : null,
      },
    });
  } catch (error) {
    // No payment page reached the shopper, so nothing can pay for these units. If this fails too,
    // the hold lapses by itself. A free order that was written has already ended its hold.
    if (held) {
      await releaseHold(db, held.storeId, held.holdId, 'cancelled').catch(() => undefined);
    }

    if (error instanceof CouponUnavailableError) {
      return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: 409 });
    }

    if (error instanceof StripeNotConfiguredError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: 503 }
      );
    }

    console.error('Storefront checkout session error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Could not start checkout',
      },
      { status: 500 }
    );
  }
}
