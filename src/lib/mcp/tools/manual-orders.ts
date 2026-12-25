/**
 * Adding an order that was paid for somewhere else.
 *
 * Two steps, so that a person hears the priced order before anything is written. The second takes only the id
 * the first returned: there is nothing for an assistant to retype, and one preview can only make one order.
 * What it makes is held. Releasing and cancelling are for a person in the admin, and no tool does either.
 */

import * as z from 'zod';
import {
  MANUAL_PAYMENT_METHODS,
  ManualOrderError,
  QUOTE_MINUTES,
  createManualOrder,
  manualOrderSchema,
  previewManualOrder,
  stockToLowerInShipStation,
  type ManualOrderAuthor,
  type PricedManualOrder,
} from '@/lib/billing/manual-orders';
import { money, moneySchema, shopperText } from '../format';
import { ToolError, defineTool, type ToolContext, type ToolDefinition } from '../types';
import { clip, clipSku } from './clip';

/** Who is adding it. The app's name is its own choice, and ends up in the admin, so it is tidied and cut. */
const author = ({ principal, store }: ToolContext): ManualOrderAuthor => ({
  storeId: store.id,
  userId: principal.userId,
  connection: {
    id: principal.connectionId,
    name: shopperText(principal.clientName, 60).written_by_shopper || 'a connected app',
  },
});

/** Clean a sentence of ours that repeats product names, which are often imported. Long enough for a list of them. */
const sentence = (text: string): string => clip(text, 4000) ?? '';

/** Pass on the messages written for people, and leave everything else to the server. */
async function told<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ManualOrderError) throw new ToolError(sentence(error.message));
    throw error;
  }
}

/** Where it is going, in one line. */
function destination({ delivery }: PricedManualOrder): string {
  if (delivery.kind === 'pickup') return 'The customer picks it up';
  if (delivery.kind === 'none') return 'Nothing to ship';
  const { addressLine1, addressLine2, city, state, postalCode, country } = delivery.address;
  return [addressLine1, addressLine2, city, `${state} ${postalCode}`, country].filter(Boolean).join(', ');
}

const previewOrder = defineTool({
  name: 'preview_order',
  title: 'Price an order to add',
  description:
    'Prices an order that was already paid for outside RebelShops, such as a cash sale, without adding it. ' +
    'Prices come from the store; you cannot set one, but you can take off a discount. It checks stock and returns every line, the totals and a quote_id. ' +
    'Ask the person for anything missing. Never assume how it was paid, and never make up a name or an address. ' +
    'Then read the whole preview back, including the warnings, and call create_order only after a clear yes to it. ' +
    `The preview lasts ${QUOTE_MINUTES} minutes and holds no stock. To change anything, preview again.`,
  example: 'Add an order: two large black tees for Sam Ortiz, paid in cash, picking them up.',
  scope: 'orders:write',
  input: manualOrderSchema,
  output: z.object({
    quote_id: z.string(),
    expires_at: z.string().describe('In UTC. After this, preview again.'),
    lines: z.array(
      z.object({
        sku: z.string(),
        product: z.string(),
        option: z.string().nullable(),
        quantity: z.number().int(),
        unit_price: moneySchema,
        line_total: moneySchema,
        left_after: z.number().int().nullable().describe('Units left once this is added. Null when stock does not limit it.'),
      })
    ),
    subtotal: moneySchema,
    discount: moneySchema,
    shipping: moneySchema,
    tax: moneySchema,
    total: moneySchema,
    customer: z.object({ name: z.string(), email: z.string().nullable(), phone: z.string().nullable() }),
    destination: z.string(),
    paid_by: z.string(),
    note: z.string().nullable(),
    stock_warnings: z.array(z.string()),
    next_step: z.string(),
  }),
  writes: true,
  // Each call keeps a new quote. Only create_order can be repeated safely.
  idempotent: false,
  hourlyLimit: 60,
  async run(context, input) {
    const { quoteId, expiresAt, order, leftAfter, warnings } = await told(previewManualOrder(author(context), input));
    const { customer, totals } = order;
    const amount = (cents: number) => money(cents, order.currency);
    return {
      data: {
        quote_id: quoteId,
        expires_at: expiresAt,
        lines: order.items.map((item) => ({
          sku: clipSku(item.sku),
          product: clip(item.name) ?? '',
          option: clip(item.variantTitle),
          quantity: item.quantity,
          unit_price: amount(item.unitPriceCents),
          line_total: amount(item.lineTotalCents),
          left_after: item.variantId ? leftAfter[item.variantId] : null,
        })),
        subtotal: amount(totals.subtotalCents),
        discount: amount(totals.discountCents),
        shipping: amount(totals.shippingCents),
        tax: amount(totals.taxCents),
        total: amount(totals.totalCents),
        customer: {
          name: `${customer.firstName} ${customer.lastName}`.trim(),
          email: customer.email || null,
          phone: customer.phone || null,
        },
        destination: destination(order),
        paid_by: MANUAL_PAYMENT_METHODS[order.paymentMethod],
        note: order.note,
        stock_warnings: warnings.map(sentence),
        next_step: 'Nothing has been added yet. Read this back and wait for a clear yes, then call create_order.',
      },
    };
  },
});

const createOrder = defineTool({
  name: 'create_order',
  title: 'Add an order',
  description:
    'Adds the order you previewed, on hold until you release it in the admin. ' +
    'Call it only after preview_order, and after the person has heard that preview and said yes to it. It takes the quote_id and nothing else. ' +
    'It takes the items out of stock and emails nobody. Nothing ships until a person releases the order in the admin, and only a person there can cancel it. ' +
    'Calling it again with the same quote_id returns the same order, so it is safe to retry after a lost answer.',
  example: 'Yes, add that order.',
  scope: 'orders:write',
  input: z.object({ quote_id: z.string().max(100).describe('From preview_order, in this conversation.') }),
  output: z.object({
    order_number: z.string(),
    already_added: z.boolean().describe('True when an earlier call had added it, so this one added nothing.'),
    admin_url: z.string(),
    lower_in_shipstation: z
      .array(z.object({ sku: z.string(), product: z.string(), quantity: z.number().int() }))
      .describe(
        'Items ShipStation goes on counting, because it is never told about an order with no parcel. The person has to lower its count by these. Empty when there is nothing to do.'
      ),
    next_step: z.string(),
  }),
  writes: true,
  idempotent: true,
  async run(context, { quote_id: quoteId }) {
    const order = await told(createManualOrder(author(context), quoteId));
    const toLower = await stockToLowerInShipStation(context.store.id, order.orderId);
    const next = order.alreadyExisted
      ? 'This order had already been added, so nothing new was. The link shows where it stands.'
      : 'The order is held and will not ship by itself. Give the person the link: they release or cancel it there.';
    return {
      data: {
        order_number: order.orderNumber,
        already_added: order.alreadyExisted,
        admin_url: `${context.origin}/admin/orders/${order.orderId}`,
        lower_in_shipstation: toLower.map((item) => ({
          sku: clipSku(item.sku),
          product: clip(item.name) ?? '',
          quantity: item.quantity,
        })),
        next_step:
          toLower.length > 0
            ? `${next} Tell them to lower ShipStation's count for the items listed, before they mark the order finished. Otherwise a sync puts them back on sale.`
            : next,
      },
      ...(!order.alreadyExisted && { record: { type: 'order' as const, id: order.orderId } }),
    };
  },
});

/** Previewing and adding an order. */
export const manualOrderTools: readonly ToolDefinition[] = [previewOrder, createOrder];
