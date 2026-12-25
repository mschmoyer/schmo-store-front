/**
 * Pricing an order a merchant is adding by hand.
 *
 * The result is stored, and the order is written from what was stored: what was read back to the merchant is
 * what they get, and there is nothing to retype.
 */

import * as z from 'zod';
import { db } from '@/lib/database/connection';
import { sellableVariantStock } from '@/lib/inventory/sellable';
import { repriceCart } from '../cart';
import { formatMoney } from '../money';
import { lineLabel } from '../reservations';
import { MAX_ORDER_CENTS, MAX_QUANTITY, manualOrderSchema, type ManualOrderInput } from './input';
import { ManualOrderError, type ManualDelivery, type ManualOrderAuthor, type PricedManualOrder } from './types';

/** How long a price is kept. */
export const QUOTE_MINUTES = 15;

/** An order as priced, and the id that adds it. */
export interface ManualOrderPreview {
  readonly quoteId: string;
  readonly expiresAt: string;
  readonly order: PricedManualOrder;
  /** Units left after this order, by variant id. Null when that is not counted. */
  readonly leftAfter: Readonly<Record<string, number | null>>;
  /** Things worth knowing that do not stop the order. */
  readonly warnings: readonly string[];
}

/** An option a requested item could be. */
interface Candidate extends Record<string, unknown> {
  id: string;
  product_id: string;
  sku: string;
  product_sku: string;
  name: string;
  choice: string | null;
  available: number;
  backorder: boolean;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Every option the items could mean, in this store only. */
async function findCandidates(storeId: string, items: ManualOrderInput['items']): Promise<Candidate[]> {
  const { rows } = await db.query<Candidate>(
    `SELECT v.id, v.product_id, v.sku, p.sku AS product_sku, COALESCE(NULLIF(p.override_name, ''), p.name) AS name,
            (SELECT string_agg(ov.value, ' / ' ORDER BY o.position)
               FROM variant_option_values vov
               JOIN product_options o ON o.id = vov.option_id
               JOIN product_option_values ov ON ov.id = vov.value_id
              WHERE vov.variant_id = v.id AND vov.store_id = v.store_id) AS choice,
            ${sellableVariantStock('v')} AS available, (v.track_inventory AND v.allow_backorder) AS backorder
       FROM product_variants v
       JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
      WHERE v.store_id = $1
        AND (lower(v.sku) = ANY($2::text[]) OR lower(p.sku) = ANY($2::text[])
             OR v.id = ANY($3::uuid[]) OR v.product_id = ANY($4::uuid[]))
      ORDER BY v.position, v.id`,
    [
      storeId,
      items.flatMap(({ sku }) => (sku ? [sku.toLowerCase()] : [])),
      items.flatMap(({ variant_id: id }) => (id ? [id] : [])),
      items.flatMap(({ product_id: id }) => (id ? [id] : [])),
    ]
  );
  return rows;
}

/**
 * Settle which option an item is, or say what to ask for.
 *
 * A SKU that is only a product's own, on a product with options, does not choose one.
 */
function settle(item: ManualOrderInput['items'][number], candidates: readonly Candidate[]): Candidate | string {
  const { sku, product_id: productId, variant_id: variantId } = item;
  if (!sku && !productId && !variantId) return 'Every item needs a SKU, or a product id.';

  const fits = candidates.filter(
    (row) => (!productId || same(row.product_id, productId)) && (!variantId || same(row.id, variantId))
  );
  const exact = sku ? fits.filter((row) => same(row.sku, sku)) : fits;
  const found = exact.length > 0 || !sku ? exact : fits.filter((row) => same(row.product_sku, sku));
  if (found.length === 1) return found[0];
  if (found.length > 1) {
    const options = found.slice(0, 30).map((row) => `${row.sku} (${row.choice ?? 'no choices'})`);
    const more = found.length > options.length ? `, and ${found.length - options.length} more` : '';
    return `${found[0].name} comes in options. Use the SKU of one: ${options.join(', ')}${more}.`;
  }
  if (sku && candidates.some((row) => same(row.sku, sku))) {
    return `The SKU “${sku}” belongs to a different product or option than the id given with it.`;
  }
  return sku
    ? `There is no product with the SKU “${sku}” in this store.`
    : `There is no product with the id ${variantId ?? productId} in this store.`;
}

/** Work out how it reaches the customer, without ever filling in an address nobody gave. */
function settleDelivery(input: ManualOrderInput, ships: readonly string[]): ManualDelivery {
  const { address, pickup } = input;
  if (address && pickup) {
    throw new ManualOrderError('An order is either picked up or shipped. Give an address, or say it is a pickup.', 'invalid');
  }
  if (address) {
    const country = address.country ?? 'US';
    // ShipStation turns "Texas" away, and by then the merchant has moved on.
    if (country === 'US' && !/^[a-z]{2}$/i.test(address.state)) {
      throw new ManualOrderError('Give the state as two letters, such as TX.', 'invalid');
    }
    return {
      kind: 'ship',
      address: {
        addressLine1: address.line1,
        addressLine2: address.line2 || undefined,
        city: address.city,
        state: country === 'US' ? address.state.toUpperCase() : address.state,
        postalCode: address.postal_code,
        country,
      },
    };
  }
  if (input.shipping_cents) {
    throw new ManualOrderError(
      'Shipping was charged but there is no address to ship to. Give the address, or leave shipping out.',
      'invalid'
    );
  }
  if (pickup) return { kind: 'pickup' };
  if (ships.length === 0) return { kind: 'none' };
  throw new ManualOrderError(
    `${ships.join(', ')} ${ships.length === 1 ? 'needs' : 'need'} to reach the customer. Give a shipping address, or say it is a pickup.`,
    'invalid'
  );
}

/** Check the shape of what was sent, naming each field that is wrong. */
function parse(input: unknown): ManualOrderInput {
  const parsed = manualOrderSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue: z.core.$ZodIssue) =>
    [issue.path.join('.'), issue.message].filter(Boolean).join(': ')
  );
  throw new ManualOrderError(problems.join(' '), 'invalid');
}

/**
 * Price an order and keep the result for {@link QUOTE_MINUTES}. Nothing is sold and no stock is held.
 *
 * @param by - Who is adding it.
 * @param input - {@link manualOrderSchema}, unchecked.
 * @param emailShopper - Send the shopper a confirmation and tracking. Ignored for an app: it never may.
 * @returns The priced order.
 * @throws {ManualOrderError} Naming every item that is wrong, not only the first.
 */
export async function previewManualOrder(
  by: ManualOrderAuthor,
  input: unknown,
  emailShopper = false
): Promise<ManualOrderPreview> {
  const wanted = parse(input);

  const candidates = await findCandidates(by.storeId, wanted.items);
  const settled = wanted.items.map((item) => ({ quantity: item.quantity, found: settle(item, candidates) }));
  const problems = settled.flatMap(({ found }) => (typeof found === 'string' ? [found] : []));
  const lines = settled.flatMap(({ quantity, found }) => (typeof found === 'string' ? [] : [{ quantity, ...found }]));

  const store = await db.query<{ currency: string }>(
    `SELECT COALESCE(currency, 'USD') AS currency FROM stores WHERE id = $1`,
    [by.storeId]
  );
  const cart = await repriceCart({
    storeId: by.storeId,
    items: lines.map((line) => ({ product_id: line.product_id, variant_id: line.id, quantity: line.quantity })),
    currency: store.rows[0].currency,
  });
  problems.push(...cart.rejected.map((line) => line.message));
  // Two lines of one item are added up, and together can pass a limit that neither did.
  for (const item of cart.items) {
    if (item.quantity > MAX_QUANTITY) {
      problems.push(`${lineLabel(item)} comes to ${item.quantity}, and one order can have ${MAX_QUANTITY} of an item at most.`);
    }
  }
  if (problems.length > 0) throw new ManualOrderError([...new Set(problems)].join(' '), 'invalid');

  const { items, currency } = cart;
  const { subtotalCents } = cart.totals;
  const [discountCents, shippingCents, taxCents] = [wanted.discount_cents, wanted.shipping_cents, wanted.tax_cents].map(
    (amount) => amount ?? 0
  );
  if (discountCents > subtotalCents) {
    throw new ManualOrderError(
      `The discount, ${formatMoney(discountCents, currency)}, is more than the items come to, ${formatMoney(subtotalCents, currency)}.`,
      'invalid'
    );
  }
  const totalCents = subtotalCents - discountCents + shippingCents + taxCents;
  if (Math.max(subtotalCents, totalCents) > MAX_ORDER_CENTS) {
    throw new ManualOrderError(`One order can come to ${formatMoney(MAX_ORDER_CENTS, currency)} at most.`, 'invalid');
  }

  const { customer } = wanted;
  const order: PricedManualOrder = {
    items,
    currency,
    totals: { subtotalCents, discountCents, shippingCents, taxCents, totalCents },
    customer: {
      firstName: customer.first_name,
      lastName: customer.last_name ?? '',
      email: customer.email ?? '',
      phone: customer.phone ?? '',
    },
    delivery: settleDelivery(wanted, items.filter((item) => item.requiresShipping).map(lineLabel)),
    paymentMethod: wanted.payment_method,
    note: wanted.note || null,
    emailsShopper: emailShopper && by.connection === null,
  };
  if (order.emailsShopper && !order.customer.email) {
    throw new ManualOrderError('To email the customer, add their email address.', 'invalid');
  }

  const warnings: string[] = [];
  const leftAfter: Record<string, number | null> = {};
  for (const item of items) {
    const id = item.variantId!;
    const limit = cart.stock[id];
    leftAfter[id] = limit === null ? null : limit - item.quantity;
    if (leftAfter[id] === 0) warnings.push(`This takes the last of ${lineLabel(item)}.`);
    const on = lines.find((line) => line.id === id);
    if (on?.backorder && on.available < item.quantity) {
      warnings.push(`${lineLabel(item)}: ${Math.max(on.available, 0)} in stock, so this order oversells it.`);
    }
  }

  const { rows } = await db.query<{ id: string; expires_at: Date }>(
    `INSERT INTO manual_order_quotes (store_id, user_id, connection_id, priced, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(mins => $5))
     RETURNING id, expires_at`,
    [by.storeId, by.userId, by.connection?.id ?? null, JSON.stringify(order), QUOTE_MINUTES]
  );
  return { quoteId: rows[0].id, expiresAt: rows[0].expires_at.toISOString(), order, leftAfter, warnings };
}

/**
 * Forget the prices nobody used, which hold a customer's name and address. For the daily clean-up.
 *
 * One that became an order is kept, already emptied, so that asking again still finds the order.
 *
 * @returns How many were deleted.
 */
export async function deleteLapsedQuotes(): Promise<number> {
  const result = await db.query(
    `DELETE FROM manual_order_quotes WHERE order_id IS NULL AND expires_at < NOW() - INTERVAL '1 day'`
  );
  return result.rowCount ?? 0;
}
