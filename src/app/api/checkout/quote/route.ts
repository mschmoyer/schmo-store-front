/**
 * POST /api/checkout/quote
 *
 * Server-authoritative pricing preview for the storefront checkout page.
 *
 * The checkout UI must never show a total it computed itself, otherwise the shopper can see one
 * number and be charged another. This endpoint runs exactly the same re-pricing, stock check and
 * coupon logic as `POST /api/checkout/session`, but creates nothing in Stripe.
 */

import { NextRequest, NextResponse } from 'next/server';
import { limitByIp } from '@/lib/auth/public-limit';
import { db } from '@/lib/database/connection';
import { PUBLIC_STORE_SQL } from '@/lib/database/public-store';
import { repriceCart } from '@/lib/billing/cart';
import { isHoldId } from '@/lib/billing/reservations';
import { SHIPPING_OPTIONS } from '@/lib/billing/cart-pricing';
import { formatMoney } from '@/lib/billing/money';
import { getPaymentAccountForStore } from '@/lib/billing/payment-accounts';
import { resolvePaymentReadiness } from '@/lib/billing/payment-readiness';
import type { ClientCartItem } from '@/lib/billing/types';
import { isStripeConfigured } from '@/lib/stripe/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Request body for a quote. Money values are not accepted. */
interface QuoteRequest {
  storeSlug?: string;
  storeId?: string;
  items?: ClientCartItem[];
  /** The shopper's own hold, when they came back from the payment page. Its units are theirs. */
  previousHoldId?: string | null;
  couponCode?: string | null;
  shippingMethod?: string | null;
  destination?: { state?: string; postalCode?: string; country?: string };
}

/**
 * Price a cart without creating a Stripe session.
 *
 * @param request - The inbound request.
 * @returns JSON with server-computed totals, coupon result, shipping options and payment state.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: QuoteRequest;

  try {
    body = (await request.json()) as QuoteRequest;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const identifier = body.storeId ?? body.storeSlug;
  if (!identifier) {
    return NextResponse.json(
      { success: false, error: 'storeSlug or storeId is required' },
      { status: 400 }
    );
  }

  try {
    // Quoting a code says whether it exists, which makes this a place to guess them.
    const limited = body.couponCode ? await limitByIp(request, 'coupon', 120) : null;
    if (limited) return limited;

    const storeResult = await db.query<{ id: string; currency: string }>(
      `SELECT id, COALESCE(currency, 'USD') AS currency
         FROM stores
        WHERE (id::text = $1 OR store_slug = $1) AND ${PUBLIC_STORE_SQL}
        LIMIT 1`,
      [identifier]
    );

    const store = storeResult.rows[0];
    if (!store) {
      return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
    }

    const items = Array.isArray(body.items) ? body.items : [];

    const priced = await repriceCart({
      storeId: store.id,
      items,
      couponCode: body.couponCode ?? null,
      shippingMethod: body.shippingMethod ?? null,
      destination: body.destination,
      currency: store.currency,
      ownHoldId: isHoldId(body.previousHoldId) ? body.previousHoldId : null,
    });

    const payments = resolvePaymentReadiness(
      isStripeConfigured(),
      await getPaymentAccountForStore(store.id)
    );

    return NextResponse.json({
      success: true,
      data: {
        currency: priced.currency,
        items: priced.items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId ?? null,
          variantTitle: item.variantTitle ?? null,
          sku: item.sku,
          name: item.name,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          unitPrice: formatMoney(item.unitPriceCents, priced.currency),
          lineTotalCents: item.lineTotalCents,
          lineTotal: formatMoney(item.lineTotalCents, priced.currency),
          imageUrl: item.imageUrl,
        })),
        rejected: priced.rejected,
        totals: {
          ...priced.totals,
          subtotal: formatMoney(priced.totals.subtotalCents, priced.currency),
          discount: formatMoney(priced.totals.discountCents, priced.currency),
          shipping: formatMoney(priced.totals.shippingCents, priced.currency),
          tax: formatMoney(priced.totals.taxCents, priced.currency),
          total: formatMoney(priced.totals.totalCents, priced.currency),
        },
        coupon: priced.coupon
          ? {
              code: priced.coupon.code,
              description: priced.coupon.description,
              discountCents: priced.coupon.discountCents,
              discount: formatMoney(priced.coupon.discountCents, priced.currency),
            }
          : null,
        couponRejected: Boolean(body.couponCode?.trim()) && priced.coupon === null,
        shippingMethod: priced.shippingMethod,
        shippingOptions: SHIPPING_OPTIONS.map((option) => ({
          id: option.id,
          name: option.name,
          description: option.description,
          estimatedDays: option.estimatedDays,
          priceCents: option.priceCents,
          price: formatMoney(option.priceCents, priced.currency),
        })),
        payments: {
          enabled: payments.ready,
          // A zero total needs no card, so the storefront must not gate the order on a payment
          // account the store has not connected. `POST /api/checkout/session` applies the same
          // rule server-side; this only stops the button from being disabled for no reason.
          required: priced.totals.totalCents > 0,
        },
      },
    });
  } catch (error) {
    console.error('Checkout quote error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Could not price your cart',
      },
      { status: 500 }
    );
  }
}
