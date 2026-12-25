/**
 * Writing an order a merchant previewed.
 *
 * The one input is the quote's id, so what is written is what was read back. The order starts held: nothing
 * reaches ShipStation until a person releases it in the admin, however it was added.
 */

import type { PoolClient } from 'pg';
import { sameSku } from '@/lib/catalog/variants';
import { db } from '@/lib/database/connection';
import { enqueueOrderEmail } from '@/lib/email/order-emails';
import { repriceCart } from '../cart';
import { centsToDecimalString, formatMoney } from '../money';
import { nextOrderNumber, writeOrderLines } from '../orders';
import { isHoldId as isUuid, lineLabel, lockProducts } from '../reservations';
import { EXTERNAL_PAYMENT } from './labels';
import { ManualOrderError, type ManualOrderAuthor, type PricedManualOrder } from './types';

/** The order a quote became. */
export interface CreatedManualOrder {
  readonly orderId: string;
  readonly orderNumber: string;
  /** True when this quote had already been used, so nothing new was added. */
  readonly alreadyExisted: boolean;
  /** Whether a confirmation was queued. The caller must then drain the store's queue. */
  readonly emailQueued: boolean;
}

interface QuoteRow extends Record<string, unknown> {
  priced: PricedManualOrder;
  order_id: string | null;
  spent: boolean;
  expired: boolean;
}

const NOT_FOUND = 'That preview was not found. Preview the order again.';

/** Say why an order is waiting, and what ends the wait. */
function holdReason(by: ManualOrderAuthor, order: PricedManualOrder): string {
  const how = by.connection ? `Added through ${by.connection.name}.` : 'Added by hand.';
  switch (order.delivery.kind) {
    case 'pickup':
      return `${how} The customer is picking it up. Mark it as picked up when they have it.`;
    case 'none':
      return `${how} There is nothing to ship. Mark it as done when it is finished.`;
    case 'ship':
      return `${how} Check it, then release it to ship.`;
  }
}

/**
 * Compare an order with the catalogue as it stands, under the product locks.
 *
 * Stock is asked the way checkout asks it: only running short counts, not every sale made since.
 */
async function changesSince(client: PoolClient, storeId: string, order: PricedManualOrder): Promise<string[]> {
  const now = await repriceCart({
    storeId,
    items: order.items.map((item) => ({
      product_id: item.productId,
      variant_id: item.variantId,
      quantity: item.quantity,
    })),
    currency: order.currency,
    on: client,
  });
  const changes = now.rejected.map((line) => line.message);
  for (const item of order.items) {
    const current = now.items.find((line) => line.variantId === item.variantId);
    if (!current) continue;
    const label = lineLabel(item);
    if (current.unitPriceCents !== item.unitPriceCents) {
      const [then, today] = [item, current].map((line) => formatMoney(line.unitPriceCents, order.currency));
      changes.push(`${label} was ${then} and is now ${today}.`);
    }
    // Stock was checked for the quantity that came back, so only that quantity may be sold.
    if (current.quantity !== item.quantity) changes.push(`Only ${current.quantity} of ${label} can go on one order.`);
    if (!sameSku(current.sku, item.sku)) changes.push(`${label} was ${item.sku} and is now ${current.sku}.`);
    if (order.delivery.kind === 'none' && current.requiresShipping) changes.push(`${label} now has to be shipped.`);
  }
  return changes;
}

/** Write the order row. */
async function insertOrder(client: PoolClient, by: ManualOrderAuthor, order: PricedManualOrder): Promise<{ id: string; order_number: string }> {
  const { customer, delivery, totals } = order;
  // The address columns cannot be null. Empty says there is none; anything else would be made up.
  const address = delivery.kind === 'ship' ? delivery.address : null;
  const { rows } = await client.query<{ id: string; order_number: string }>(
    `INSERT INTO orders (
        store_id, order_number, source, created_via, created_by, emails_shopper,
        customer_email, customer_first_name, customer_last_name, customer_phone,
        shipping_first_name, shipping_last_name, shipping_address_line1, shipping_address_line2,
        shipping_city, shipping_state, shipping_postal_code, shipping_country, shipping_method,
        subtotal, discount_amount, shipping_amount, tax_amount, total_amount, currency,
        payment_method, payment_provider, payment_status, paid_at, notes,
        status, fulfillment_status, fulfillment_hold_reason, fulfillment_sync_status
     ) VALUES (
        $1, $2, 'manual', $3, $4, $5,
        $6, $7, $8, $9,
        $7, $8, $10, $11,
        $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22,
        $23, $24, 'paid', CURRENT_TIMESTAMP, $25,
        'processing', 'unfulfilled', $26, 'on_hold'
     )
     RETURNING id, order_number`,
    [
      by.storeId,
      await nextOrderNumber(client, by.storeId),
      by.connection ? `app: ${by.connection.name}` : 'admin',
      by.userId,
      order.emailsShopper,
      customer.email,
      customer.firstName,
      customer.lastName,
      customer.phone || null,
      address?.addressLine1 ?? '',
      address?.addressLine2 ?? null,
      address?.city ?? '',
      address?.state ?? '',
      address?.postalCode ?? '',
      address?.country ?? null,
      delivery.kind === 'ship' ? null : delivery.kind,
      centsToDecimalString(totals.subtotalCents),
      centsToDecimalString(totals.discountCents),
      centsToDecimalString(totals.shippingCents),
      centsToDecimalString(totals.taxCents),
      centsToDecimalString(totals.totalCents),
      order.currency,
      order.paymentMethod,
      EXTERNAL_PAYMENT,
      order.note,
      holdReason(by, order),
    ]
  );
  return rows[0];
}

/**
 * Add the order a quote priced. A quote makes one order: asking again returns the same one.
 *
 * @param by - Who is adding it. Must be who previewed it, the same way they previewed it.
 * @param quoteId - From {@link previewManualOrder}.
 * @returns The order.
 * @throws {ManualOrderError} When the quote is somebody else's, has lapsed, or no longer matches the catalogue.
 */
export async function createManualOrder(by: ManualOrderAuthor, quoteId: string): Promise<CreatedManualOrder> {
  if (!isUuid(quoteId)) throw new ManualOrderError(NOT_FOUND, 'not_found');

  const created = await db.transaction(async (client) => {
    // Whoever is second waits here, then finds the order the first one wrote.
    const quote = await client.query<QuoteRow>(
      `SELECT priced, order_id, spent_at IS NOT NULL AS spent, expires_at <= NOW() AS expired
         FROM manual_order_quotes
        WHERE id = $1 AND store_id = $2 AND user_id = $3 AND connection_id IS NOT DISTINCT FROM $4::uuid
          FOR UPDATE`,
      [quoteId, by.storeId, by.userId, by.connection?.id ?? null]
    );
    const row = quote.rows[0];
    if (!row) throw new ManualOrderError(NOT_FOUND, 'not_found');
    if (row.order_id) {
      // A second statement on purpose. A join above would be read as of before the wait, when there was no order.
      const { rows } = await client.query<{ order_number: string }>(
        'SELECT order_number FROM orders WHERE id = $1 AND store_id = $2',
        [row.order_id, by.storeId]
      );
      return { orderId: row.order_id, orderNumber: rows[0].order_number, alreadyExisted: true, emailsShopper: false };
    }
    if (row.spent) throw new ManualOrderError('The order from that preview has been deleted. Preview it again.', 'conflict');
    if (row.expired) {
      throw new ManualOrderError('That preview has lapsed, and nothing was added. Preview the order again.', 'conflict');
    }

    const order = row.priced;
    await lockProducts(client, by.storeId, order.items);
    const changes = await changesSince(client, by.storeId, order);
    if (changes.length > 0) {
      throw new ManualOrderError(
        `Something changed since the preview, so nothing was added. ${changes.join(' ')} Preview the order again.`,
        'conflict'
      );
    }

    const { id: orderId, order_number: orderNumber } = await insertOrder(client, by, order);
    await writeOrderLines(client, by.storeId, orderId, order.items);
    // The order holds the customer's details now. One copy is enough.
    await client.query(
      `UPDATE manual_order_quotes SET order_id = $2, spent_at = NOW(), priced = '{}' WHERE id = $1 AND store_id = $3`,
      [quoteId, orderId, by.storeId]
    );
    return { orderId, orderNumber, alreadyExisted: false, emailsShopper: order.emailsShopper };
  });

  const { emailsShopper, ...order } = created;
  if (emailsShopper) {
    await enqueueOrderEmail({
      order_id: order.orderId,
      store_id: by.storeId,
      notification_type: 'confirmation',
      tracking_number: null,
    });
  }
  return { ...order, emailQueued: emailsShopper };
}
