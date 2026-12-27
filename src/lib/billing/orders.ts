/**
 * Transactional creation of a paid storefront order (flow B). An order a merchant adds by hand is written by
 * `manual-orders/`, which shares {@link nextOrderNumber} and {@link writeOrderLines} with this.
 *
 * Called from the Stripe webhook on `checkout.session.completed`, and directly from
 * `POST /api/checkout/session` when the server-priced total is zero and there is no payment to
 * wait for. Everything - order header, order items, inventory movement, coupon usage, and the
 * checkout-session bookkeeping - happens inside a single transaction so a partial write is
 * impossible.
 *
 * Inventory note: inserting into `order_items` fires the pre-existing
 * `update_inventory_on_order_item_insert` trigger, which posts a sale against the variant's stock.
 * This module therefore does **not** touch stock itself (that would double-decrement); it decrements
 * the ShipStation-synced `inventory.available` ledger, which has no trigger.
 *
 * **A paid order is always written.** The money has moved by the time this runs, so running out of
 * stock, or finding the chosen variant deleted, is not a reason to refuse. It is a reason to stop
 * the parcel: the order is recorded, says what is wrong, and stays out of ShipStation until the
 * merchant releases it.
 */

import type { PoolClient } from 'pg';
import { db } from '@/lib/database/connection';
import { sameSku } from '@/lib/catalog/variants';
import { centsToDecimalString } from './money';
import { findHoldForSession, findShortages, lineLabel, lockProducts, releaseHold } from './reservations';
import { enqueueOrderEmail } from '@/lib/email/order-emails';
import { withLiveThumbnails } from '@/lib/media/references';
import { enqueueOrderPush } from '@/lib/shipstation/orderPush';
import type {
  CartTotals,
  CheckoutCustomerDetails,
  CheckoutShippingAddress,
  PricedLineItem,
} from './types';

/** Everything needed to write a paid order. */
export interface CreatePaidOrderInput {
  readonly storeId: string;
  readonly items: readonly PricedLineItem[];
  readonly totals: CartTotals;
  readonly currency: string;
  readonly customer: CheckoutCustomerDetails;
  readonly shippingAddress: CheckoutShippingAddress;
  readonly shippingMethod: string | null;
  readonly couponId: string | null;
  readonly stripeCheckoutSessionId: string;
  readonly stripePaymentIntentId: string | null;
  readonly stripeAccountId: string | null;
  /** Amount Stripe actually captured, in cents. Authoritative for reconciliation. */
  readonly amountCapturedCents: number;
  readonly applicationFeeCents: number | null;
  /** How the order was settled. Defaults to a Stripe card charge. */
  readonly paymentMethod?: string;
  /** Payment provider recorded on the order. `'none'` for a zero-total order. */
  readonly paymentProvider?: string;
}

/** The order that was created (or that already existed). */
export interface CreatedOrder {
  readonly orderId: string;
  readonly orderNumber: string;
  /** True when a prior webhook delivery had already created this order. */
  readonly alreadyExisted: boolean;
  /** Why the order must not ship yet, or null when it can. */
  readonly holdReason?: string | null;
}

/**
 * Find an order previously created for a Stripe Checkout Session.
 *
 * @param sessionId - The Stripe Checkout Session id.
 * @returns The existing order, or `null`.
 */
export async function findOrderByCheckoutSession(
  sessionId: string
): Promise<{ orderId: string; orderNumber: string } | null> {
  const result = await db.query<{ id: string; order_number: string }>(
    `SELECT id, order_number FROM orders WHERE stripe_checkout_session_id = $1 LIMIT 1`,
    [sessionId]
  );

  const row = result.rows[0];
  return row ? { orderId: row.id, orderNumber: row.order_number } : null;
}

/** A sold variant as it stands now. */
interface CurrentVariant extends Record<string, unknown> {
  id: string;
  product_id: string;
  sku: string;
  weight: string | null;
  weight_unit: string | null;
  has_options: boolean;
}

/**
 * Settle which variant each paid line is, without ever substituting one.
 *
 * What the shopper bought is what the snapshot says, down to the SKU. This only fills in the id for a
 * checkout priced before variants existed, and reports a line whose variant has since been deleted or
 * given a different SKU: shipping either without a look is how the wrong item goes out.
 *
 * @param client - The transaction holding the product locks.
 * @param storeId - The tenant.
 * @param items - The lines as priced.
 * @returns The lines to record, and anything the merchant has to check.
 */
async function settleVariants(
  client: PoolClient,
  storeId: string,
  items: readonly PricedLineItem[]
): Promise<{ items: PricedLineItem[]; problems: string[] }> {
  const { rows } = await client.query<CurrentVariant>(
    `SELECT v.id, v.product_id, v.sku, v.weight, v.weight_unit,
            EXISTS (SELECT 1 FROM product_options o
                     WHERE o.product_id = v.product_id AND o.store_id = v.store_id) AS has_options
       FROM product_variants v
      WHERE v.store_id = $1
        AND (v.id = ANY($2::uuid[]) OR (v.product_id = ANY($3::uuid[]) AND (
              lower(v.sku) = ANY($4::text[])
              OR NOT EXISTS (SELECT 1 FROM product_options o
                              WHERE o.product_id = v.product_id AND o.store_id = v.store_id))))`,
    [
      storeId,
      items.flatMap((item) => (item.variantId ? [item.variantId] : [])),
      items.flatMap((item) => (item.variantId ? [] : [item.productId])),
      items.map((item) => item.sku.toLowerCase()),
    ]
  );

  const problems: string[] = [];
  const settled = items.map((item): PricedLineItem => {
    const mine = rows.filter((row) => row.product_id === item.productId);
    if (item.variantId) {
      const current = mine.find((row) => row.id === item.variantId);
      if (!current) {
        problems.push(`${lineLabel(item)} was deleted while it was being bought.`);
      } else if (!sameSku(current.sku, item.sku)) {
        problems.push(`${lineLabel(item)} was sold as ${item.sku} and is now ${current.sku}.`);
      }
      return item;
    }

    const current =
      mine.find((row) => sameSku(row.sku, item.sku)) ?? mine.find((row) => !row.has_options);
    if (!current) {
      problems.push(`${lineLabel(item)} (${item.sku}) no longer matches any option of that product.`);
      return item;
    }
    return {
      ...item,
      variantId: current.id,
      weight: item.weight ?? (current.weight === null ? null : Number(current.weight)),
      weightUnit: item.weightUnit ?? current.weight_unit,
    };
  });
  return { items: settled, problems };
}

/**
 * Take the store's next order number.
 *
 * The number is a count, so two orders written at once would take the same one and the second would fail. The
 * lock lasts until the transaction ends. Take it after {@link lockProducts}, as every writer does.
 *
 * @param client - The transaction writing the order.
 * @param storeId - The tenant.
 * @returns The number.
 */
export async function nextOrderNumber(client: PoolClient, storeId: string): Promise<string> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('order_number:' || $1::text, 0))`, [storeId]);
  const { rows } = await client.query<{ order_number: string }>(
    `SELECT generate_order_number($1::uuid) AS order_number`,
    [storeId]
  );
  return rows[0].order_number;
}

/**
 * Write an order's lines and take what they sold out of stock.
 *
 * @param client - The transaction writing the order.
 * @param storeId - The tenant.
 * @param orderId - The order.
 * @param items - The lines as priced.
 * @returns Nothing.
 */
export async function writeOrderLines(
  client: PoolClient,
  storeId: string,
  orderId: string,
  items: readonly PricedLineItem[]
): Promise<void> {
  // The images may have been deleted since the cart was priced. That never stops the order.
  for (const item of await withLiveThumbnails(client, items)) {
    // This insert fires update_inventory_on_order_item_insert, which posts the sale.
    await client.query(
      `INSERT INTO order_items (
          store_id, order_id, product_id, product_sku, product_name, product_image_url,
          unit_price, quantity, total_price, variant_id, variant_title, variant_options,
          weight, weight_unit, requires_shipping, barcode
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        storeId,
        orderId,
        item.productId,
        item.sku,
        item.name,
        item.imageUrl,
        centsToDecimalString(item.unitPriceCents),
        item.quantity,
        centsToDecimalString(item.lineTotalCents),
        item.variantId ?? null,
        item.variantTitle ?? null,
        JSON.stringify(item.variantOptions ?? []),
        item.weight ?? null,
        item.weightUnit ?? null,
        item.requiresShipping,
        item.barcode ?? null,
      ]
    );

    // Decrement the ShipStation-synced availability ledger (no trigger on this table).
    await client.query(
      `UPDATE inventory
          SET available = GREATEST(available - $3, 0),
              allocated = allocated + $3,
              updated_at = CURRENT_TIMESTAMP
        WHERE store_id = $1 AND lower(sku) = lower($2)`,
      [storeId, item.sku, item.quantity]
    );
  }
}

/**
 * Create a paid order, its line items, inventory movements and coupon usage in one transaction.
 *
 * Idempotent on `stripe_checkout_session_id`: a duplicate webhook delivery returns the existing
 * order instead of creating a second one.
 *
 * @param input - The server-priced order to write.
 * @returns The created (or pre-existing) order.
 */
export async function createPaidOrder(input: CreatePaidOrderInput): Promise<CreatedOrder> {
  const created = await db.transaction(async (client: PoolClient) => {
    // Two deliveries of one event can run at once. Whoever is second waits here, then finds the order.
    await client.query(
      `SELECT 1 FROM checkout_sessions WHERE stripe_checkout_session_id = $1 AND store_id = $2 FOR UPDATE`,
      [input.stripeCheckoutSessionId, input.storeId]
    );

    // Idempotency: another delivery of the same event may already have written this order.
    const existing = await client.query<{
      id: string;
      order_number: string;
      fulfillment_hold_reason: string | null;
    }>(
      `SELECT id, order_number, fulfillment_hold_reason FROM orders WHERE stripe_checkout_session_id = $1 FOR UPDATE`,
      [input.stripeCheckoutSessionId]
    );

    if (existing.rows.length > 0) {
      return {
        orderId: existing.rows[0].id,
        orderNumber: existing.rows[0].order_number,
        alreadyExisted: true,
        holdReason: existing.rows[0].fulfillment_hold_reason,
      };
    }

    // The units were held when checkout started, so this normally finds them waiting. It will not
    // when the payment was reported after the hold lapsed, or stock was removed in the meantime.
    await lockProducts(client, input.storeId, input.items);
    const sold = await settleVariants(client, input.storeId, input.items);
    const holdId = await findHoldForSession(client, input.storeId, input.stripeCheckoutSessionId);
    const shortages = await findShortages(client, input.storeId, sold.items, holdId);
    const problems = [...sold.problems, ...shortages.map((shortage) => shortage.message)];
    const holdReason =
      problems.length > 0 ? `Paid, but check before shipping. ${problems.join(' ')}` : null;
    // Same transaction as the sale below, so the units are never counted twice or let go between.
    if (holdId) await releaseHold(client, input.storeId, holdId, 'sold');

    const orderNumber = await nextOrderNumber(client, input.storeId);

    const orderResult = await client.query<{ id: string }>(
      `INSERT INTO orders (
          store_id, order_number,
          customer_email, customer_first_name, customer_last_name, customer_phone,
          shipping_first_name, shipping_last_name,
          shipping_address_line1, shipping_address_line2,
          shipping_city, shipping_state, shipping_postal_code, shipping_country,
          subtotal, tax_amount, shipping_amount, discount_amount, total_amount,
          payment_method, payment_status, payment_provider, payment_transaction_id,
          stripe_checkout_session_id, stripe_payment_intent_id, stripe_account_id,
          amount_total, currency, application_fee_amount, paid_at,
          shipping_method, status, fulfillment_status,
          fulfillment_hold_reason, fulfillment_sync_status
       ) VALUES (
          $1, $2,
          $3, $4, $5, $6,
          $7, $8,
          $9, $10,
          $11, $12, $13, $14,
          $15, $16, $17, $18, $19,
          $27, 'paid', $28, $20,
          $21, $20, $22,
          $23, $24, $25, CURRENT_TIMESTAMP,
          $26, 'processing', 'unfulfilled',
          $29::text, CASE WHEN $29::text IS NULL THEN 'pending' ELSE 'on_hold' END
       )
       RETURNING id`,
      [
        input.storeId,
        orderNumber,
        input.customer.email,
        input.customer.firstName,
        input.customer.lastName,
        input.customer.phone || null,
        input.customer.firstName,
        input.customer.lastName,
        input.shippingAddress.addressLine1,
        input.shippingAddress.addressLine2 || null,
        input.shippingAddress.city,
        input.shippingAddress.state,
        input.shippingAddress.postalCode,
        (input.shippingAddress.country || 'US').slice(0, 2).toUpperCase(),
        centsToDecimalString(input.totals.subtotalCents),
        centsToDecimalString(input.totals.taxCents),
        centsToDecimalString(input.totals.shippingCents),
        centsToDecimalString(input.totals.discountCents),
        centsToDecimalString(input.totals.totalCents),
        input.stripePaymentIntentId,
        input.stripeCheckoutSessionId,
        input.stripeAccountId,
        centsToDecimalString(input.amountCapturedCents),
        input.currency.slice(0, 3).toUpperCase(),
        input.applicationFeeCents === null
          ? null
          : centsToDecimalString(input.applicationFeeCents),
        input.shippingMethod,
        input.paymentMethod ?? 'card',
        input.paymentProvider ?? 'stripe',
        holdReason,
      ]
    );

    const orderId = orderResult.rows[0].id;

    await writeOrderLines(client, input.storeId, orderId, sold.items);

    if (input.couponId && input.totals.discountCents > 0) {
      // The update_coupon_usage_count trigger increments coupons.used_count from this row.
      await client.query(
        `INSERT INTO coupon_usage (store_id, coupon_id, order_id, customer_email, discount_amount)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (coupon_id, order_id) DO NOTHING`,
        [
          input.storeId,
          input.couponId,
          orderId,
          input.customer.email,
          centsToDecimalString(input.totals.discountCents),
        ]
      );
    }

    await client.query(
      `UPDATE checkout_sessions
          SET status = 'completed',
              order_id = $2,
              stripe_payment_intent_id = COALESCE($3, stripe_payment_intent_id),
              completed_at = NOW(),
              updated_at = NOW()
        WHERE stripe_checkout_session_id = $1`,
      [input.stripeCheckoutSessionId, orderId, input.stripePaymentIntentId]
    );

    return { orderId, orderNumber, alreadyExisted: false, holdReason };
  });

  // Hand the order to ShipStation *after* the transaction commits, and only for a
  // genuinely new order — a redelivered Stripe event must not enqueue a second push.
  //
  // Two rules meet here. The local order is authoritative and is written first, so a
  // ShipStation outage cannot fail a checkout the shopper has already paid for; and
  // the push is a queued job rather than an inline call, so it cannot extend the
  // webhook's request either. `enqueueOrderPush` reports its own failures onto
  // `orders.fulfillment_sync_status` and never throws, but it is still guarded here:
  // nothing about fulfilment may propagate into the paid-order path.
  if (!created.alreadyExisted) {
    if (created.holdReason) {
      console.error(`Order ${created.orderNumber} is paid and held back: ${created.holdReason}`);
    }
    try {
      // Refuses a held order itself, so every other way of sending one is covered too.
      await enqueueOrderPush({ orderId: created.orderId, storeId: input.storeId });
    } catch (error) {
      console.error(
        `Order ${created.orderNumber} was written but could not be queued for ShipStation:`,
        error instanceof Error ? error.message : error
      );
    }
    await enqueueOrderEmail({
      order_id: created.orderId,
      store_id: input.storeId,
      notification_type: 'confirmation',
      tracking_number: null,
    });
  }

  return created;
}

/**
 * Record a refund against an order.
 *
 * Stripe reports a running total and does not promise order of delivery, so a report smaller than what is
 * already recorded is an old one: it changes no figures.
 *
 * @param chargeId - The Stripe charge that was refunded.
 * @param paymentIntentId - The related payment intent, used as a fallback lookup key.
 * @param amountRefundedCents - Cumulative refunded amount reported by Stripe.
 * @param fullyRefunded - Whether Stripe marked the charge fully refunded.
 * @returns The affected order id, or `null` when no order matches.
 */
export async function recordRefund(
  chargeId: string | null,
  paymentIntentId: string | null,
  amountRefundedCents: number,
  fullyRefunded: boolean
): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `UPDATE orders
        SET refunded_amount = GREATEST(refunded_amount, $3::numeric),
            stripe_charge_id = COALESCE(stripe_charge_id, $1),
            payment_status = CASE WHEN $4::boolean OR payment_status = 'refunded' THEN 'refunded'
                                  ELSE 'partially_refunded' END,
            status = CASE WHEN $4::boolean THEN 'cancelled' ELSE status END,
            refunded_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
      WHERE ($1::varchar IS NOT NULL AND stripe_charge_id = $1)
         OR ($2::varchar IS NOT NULL AND stripe_payment_intent_id = $2)
      RETURNING id`,
    [chargeId, paymentIntentId, centsToDecimalString(amountRefundedCents), fullyRefunded]
  );

  return result.rows[0]?.id ?? null;
}
