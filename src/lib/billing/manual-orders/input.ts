/**
 * What a merchant says to add an order by hand. The admin screen and the assistant's `preview_order` share
 * it, so neither can accept something the other refuses.
 *
 * There is no unit price here on purpose: prices come from the database, and a merchant who sold for less
 * enters a discount.
 */

import * as z from 'zod';
import { MAX_ITEMS_PER_ORDER } from '../reservations';
import { MANUAL_PAYMENT_METHODS, type ManualPaymentMethod } from './labels';

/** Largest amount one order can come to, in cents. The columns hold ten times this. */
export const MAX_ORDER_CENTS = 999_999_999;

/** Most units of one option on an order. Checkout counts no higher, so more would be checked as this many. */
export const MAX_QUANTITY = 999;

/**
 * Drop characters nobody can see or type, which Postgres refuses to store. Tabs and line breaks stay.
 *
 * @param value - Text from a person or an assistant.
 * @returns The text without them.
 */
export function withoutControls(value: string): string {
  return value.replace(/(?![\t\n\r])[\p{Cc}\p{Cs}]/gu, '');
}

const text = (max: number) => z.string().overwrite(withoutControls).trim().max(max);
const cents = z.number().int().min(0).max(MAX_ORDER_CENTS);

/** One thing sold. */
const itemSchema = z.strictObject({
  sku: text(255).min(1).optional().describe('The SKU of the exact option sold. Enough by itself.'),
  product_id: z.uuid().optional().describe('Instead of a SKU. Add variant_id when the product has options.'),
  variant_id: z.uuid().optional().describe('Which option of the product.'),
  quantity: z
    .number()
    .int('Quantity must be a whole number.')
    .min(1, 'Quantity must be at least 1.')
    .max(MAX_QUANTITY, `Quantity can be ${MAX_QUANTITY} at most.`),
});

/** Where a parcel goes. */
const addressSchema = z.strictObject({
  line1: text(255).min(1),
  line2: text(255).optional(),
  city: text(100).min(1),
  state: text(100).min(1).describe('For the US, the two-letter code.'),
  postal_code: text(20).min(1),
  country: text(2).length(2).toUpperCase().optional().describe('Two-letter code. US when left out.'),
});

/** Everything needed to price an order added by hand. */
export const manualOrderSchema = z.object({
  items: z.array(itemSchema).min(1, 'An order needs at least one item.').max(MAX_ITEMS_PER_ORDER, `An order can have ${MAX_ITEMS_PER_ORDER} different items at most.`),
  customer: z
    .strictObject({
      first_name: text(100).min(1),
      last_name: text(100).optional(),
      email: z.email('That email address is not complete.').max(255).optional(),
      phone: text(20).optional(),
    })
    .describe('Who bought it. Ask; never make a name or an email up.'),
  address: addressSchema.optional().describe('Where to ship it. Leave out for a pickup, or when nothing ships.'),
  pickup: z.boolean().optional().describe('True when the customer collects it in person.'),
  payment_method: z
    .enum(Object.keys(MANUAL_PAYMENT_METHODS) as [ManualPaymentMethod, ...ManualPaymentMethod[]])
    .describe('How the customer already paid, outside RebelShops. Ask; never assume.'),
  discount_cents: cents.optional().describe('Taken off the items, in cents: 500 is $5.00.'),
  shipping_cents: cents.optional().describe('What the customer paid for shipping, in cents.'),
  tax_cents: cents.optional().describe('Tax the customer paid, in cents. RebelShops does not work it out.'),
  note: text(500).optional().describe('A note for the merchant. The customer does not see it.'),
});

/** {@link manualOrderSchema}, checked. */
export type ManualOrderInput = z.output<typeof manualOrderSchema>;
