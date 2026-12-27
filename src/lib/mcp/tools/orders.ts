/**
 * Reading orders.
 *
 * Who bought something is a separate permission from what was bought. Without `customers:read` a shopper is
 * a first name and an initial, and a search cannot be used to test whether a known person is a customer.
 */

import * as z from 'zod';
import { toCents } from '@/lib/billing/money';
import { findOrderId, readOrder, type OrderDetail } from '@/lib/services/orderDetail';
import { listOrders, type OrderListFilters } from '@/lib/services/orderList';
import { markOrdersReviewed, reviewMarker } from '@/lib/services/orderReview';
import {
  AGEING_THRESHOLD_DAYS,
  ORDER_STATUSES,
  describeLineVariant,
  mapOrderListRow,
  type OrderListRow,
} from '@/lib/services/orders';
import { money, moneySchema, shopperText, shopperTextSchema } from '../format';
import { MCP_SCOPES } from '../scopes';
import { ToolError, defineTool, type ToolContext, type ToolDefinition } from '../types';
import { clip, clipSku } from './clip';

/** The database's time zone, which is where the admin draws its days too. */
const TIME_ZONE = 'UTC';
const MAX_LINES = 100;

const shopper = shopperTextSchema.nullable();
const timeZone = z.string().describe('The time zone every date and time here is in');
const customerDetails = z.string().describe('Whether contact details are included, and what they need');

const canSeeCustomers = ({ principal }: ToolContext): boolean => principal.scopes.has('customers:read');

/** Say what was left out, so a missing address is not taken for an order without one. */
const customerNote = (context: ToolContext): string =>
  canSeeCustomers(context)
    ? 'Included. This is personal information about shoppers.'
    : 'First name and last initial only. Full names, emails, phone numbers, addresses and order notes need the ' +
      `permission “${MCP_SCOPES['customers:read'].label}”. Without it, a search looks at order and tracking numbers only.`;

/**
 * Name a shopper, by as much as this connection may see.
 *
 * People put a whole name, or an email address, in the first-name box. Only the leading letters are used.
 */
function customerName(context: ToolContext, first: string, last: string): z.infer<typeof shopper> {
  const full = shopperText(`${first} ${last}`);
  if (canSeeCustomers(context)) return full.written_by_shopper ? full : null;

  const [word = ''] = shopperText(first).written_by_shopper.split(' ');
  const given = word.includes('@') ? '' : (/^[\p{L}\p{M}'’-]+/u.exec(word)?.[0] ?? '');
  const initial = /^\p{L}/u.exec(shopperText(last).written_by_shopper)?.[0];
  return given ? shopperText(initial ? `${given} ${initial}.` : given, 60) : null;
}

/** Wrap a detail only `customers:read` may see. Orders entered by hand store an empty one as ''. */
const contact = (text: string | null, max = 255): z.infer<typeof shopper> =>
  text?.trim() ? shopperText(text, max) : null;

const orderSummary = z.object({
  order_number: z.string(),
  placed_at: z.string(),
  status: z.string().describe('pending, processing, shipped, completed or cancelled'),
  payment_status: z.string().nullable(),
  total: moneySchema,
  refunded: moneySchema.nullable(),
  items: z.number().int().describe('Units, across every line'),
  customer: z.object({
    name: shopper,
    email: shopper.optional(),
    destination: shopper.optional(),
  }),
  late: z.boolean().describe(`Unshipped for more than ${AGEING_THRESHOLD_DAYS} days`),
  days_since_placed: z.number().int(),
  hold_reason: z.string().nullable().describe('Why it will not ship until someone releases it in the admin'),
  not_in_shipstation: z.boolean().describe('Paid and unshipped, but ShipStation does not have it'),
  shipping_method: z.string().nullable().describe('“pickup” is collected, and “none” has nothing to ship'),
  tracking_number: z.string().nullable(),
  carrier: z.string().nullable(),
  entered_by_hand: z.boolean().describe('Added by the merchant and paid outside RebelShops'),
  admin_url: z.string(),
});

/** Describe one row of a list. */
function summarize(context: ToolContext, row: OrderListRow): z.infer<typeof orderSummary> {
  const order = mapOrderListRow(row);
  const currency = row.currency || context.store.currency;
  const refunded = toCents(row.refunded_amount);
  return {
    order_number: order.orderNumber,
    placed_at: order.createdAt,
    status: order.status,
    payment_status: order.paymentStatus,
    total: money(toCents(row.total_amount), currency),
    refunded: refunded > 0 ? money(refunded, currency) : null,
    items: order.itemCount,
    customer: {
      name: customerName(context, row.customer_first_name, row.customer_last_name),
      ...(canSeeCustomers(context) && {
        email: contact(row.customer_email),
        destination: contact(order.destination),
      }),
    },
    late: order.isAgeing,
    days_since_placed: order.ageDays,
    hold_reason: clip(order.holdReason, 500),
    not_in_shipstation: order.notInShipStation,
    shipping_method: clip(order.shippingMethod, 100),
    tracking_number: clip(order.trackingNumber),
    carrier: clip(order.carrier, 100),
    entered_by_hand: order.source === 'manual',
    admin_url: adminUrl(context, 'orders', order.id),
  };
}

const adminUrl = ({ origin }: ToolContext, section: 'orders' | 'products', id: string): string =>
  `${origin}/admin/${section}/${id}`;

const paging = {
  page: z.number().int().min(1).max(10_000).default(1),
  page_size: z.number().int().min(1).max(50).default(20),
};

const pageOfOrders = {
  time_zone: timeZone,
  total: z.number().int().describe('How many match, on every page together'),
  page: z.number().int(),
  pages: z.number().int(),
  orders: z.array(orderSummary),
  customer_details: customerDetails,
};

/** Read one page and describe it. */
async function readPage(
  context: ToolContext,
  filters: OrderListFilters,
  { page, page_size }: { page: number; page_size: number },
  order: 'queue' | 'newest'
) {
  const { rows, total } = await listOrders(context.store.id, filters, {
    limit: page_size,
    offset: (page - 1) * page_size,
    order,
  });
  return {
    time_zone: TIME_ZONE,
    total,
    page,
    pages: Math.ceil(total / page_size),
    orders: rows.map((row) => summarize(context, row)),
    customer_details: customerNote(context),
  };
}

const listNewOrders = defineTool({
  name: 'list_new_orders',
  title: 'New orders',
  description:
    'Lists the orders that came in since you last marked them reviewed, newest first. ' +
    'Listing changes nothing, so asking twice shows the same orders. Until the first time any are marked, every ' +
    'order counts as new. Cancelled orders are included. ' +
    'The answer has a `marker`. Once the person has seen the orders, offer to mark them reviewed, and pass that ' +
    'marker to mark_orders_reviewed. It covers every new order, including those on later pages, and only page 1 has it. ' +
    'For older orders, or orders by status or date, use list_orders.',
  example: 'Any new orders since I last checked?',
  scope: 'orders:read',
  writes: false,
  idempotent: true,
  input: z.object(paging),
  output: z.object({
    ...pageOfOrders,
    marker: z.string().nullable().describe('Pass this to mark_orders_reviewed exactly as it is. Null when there is nothing to mark, and on later pages'),
  }),
  async run(context, input) {
    // Before the list, never after: see `reviewMarker`.
    const marker = input.page === 1 ? await reviewMarker(context.store.id) : null;
    const found = await readPage(context, { newOnly: true }, input, 'newest');
    return { data: { ...found, marker: found.total > 0 ? marker : null } };
  },
});

const markReviewed = defineTool({
  name: 'mark_orders_reviewed',
  title: 'Mark orders reviewed',
  description:
    'Marks orders as reviewed, so they stop being listed as new. ' +
    'It covers every order up to and including the one given, and changes nothing about the orders themselves: they ' +
    'stay in list_orders. It cannot be undone, so call it only when the person asks for it or agrees to it. ' +
    'Orders that arrived after the list was made stay new.',
  example: 'I’ve seen those, mark them as reviewed',
  scope: 'orders:read',
  writes: true,
  idempotent: true,
  input: z.object({
    up_to: z.string().trim().min(1).max(80).describe('The `marker` from list_new_orders, or an order number to stop at'),
  }),
  output: z.object({
    reviewed_up_to: z.string().describe('Order number'),
    moved: z.boolean().describe('False when these were already reviewed'),
    still_new: z.number().int().describe('Orders that are still new'),
  }),
  async run({ store }, input) {
    const result = await markOrdersReviewed(store.id, input.up_to);
    if (result.outcome === 'more_arrived') {
      throw new ToolError(
        'Another order arrived since that list was made, so nothing was marked. Call list_new_orders again, show the person what is new, and use the new marker.'
      );
    }
    if (result.outcome === 'unknown_order') {
      throw new ToolError('This store has no such order, so nothing was marked. Use the marker from list_new_orders, or an order number.');
    }
    return { data: { reviewed_up_to: result.orderNumber, moved: result.moved, still_new: result.stillNew } };
  },
});

const day = z.iso.date().refine((value) => value >= '2000-01-01', 'Use a date from 2000 on');

const findOrders = defineTool({
  name: 'list_orders',
  title: 'Find orders',
  description:
    'Finds orders by status, date or search. ' +
    'With no filters it lists every order. Unshipped orders come first, longest waiting at the top, then the rest ' +
    'newest first, as in the admin. Statuses: `unshipped` is pending and processing together. `late` is unshipped for ' +
    `more than ${AGEING_THRESHOLD_DAYS} days. \`held\` is paid but stopped until someone releases it in the admin. ` +
    '`not_in_shipstation` is paid and unshipped, but missing from ShipStation; held orders are not in it. ' +
    'Dates are days in UTC, both included. Search matches part of an order number or tracking number, and part of a ' +
    'name or email when this connection may see shoppers’ details. ' +
    'For what one order contains, use get_order. To add up sales, use get_sales_report instead of these totals.',
  example: 'Which orders are late?',
  scope: 'orders:read',
  writes: false,
  idempotent: true,
  input: z.object({
    status: z.enum([...ORDER_STATUSES, 'unshipped', 'held', 'late', 'not_in_shipstation']).optional(),
    from: day.optional().describe('First day, as YYYY-MM-DD, in UTC'),
    to: day.optional().describe('Last day, included'),
    search: z.string().trim().max(100).optional(),
    ...paging,
  }),
  output: z.object(pageOfOrders),
  async run(context, input) {
    if (input.from && input.to && input.from > input.to) throw new ToolError('“from” is after “to”. Swap them.');
    const late = input.status === 'late';
    const filters: OrderListFilters = {
      status: late ? undefined : input.status,
      lateOnly: late,
      from: input.from,
      to: input.to,
      search: input.search?.replace(/[\\%_]/g, '\\$&'),
      searchNumbersOnly: !canSeeCustomers(context),
    };
    return { data: await readPage(context, filters, input, 'queue') };
  },
});

/** The address on one line. An order that is picked up has a name and a country, and no street to send it to. */
const addressOf = (order: OrderDetail): string | null =>
  order.shipping_address_line1.trim() &&
  [
    `${order.shipping_first_name} ${order.shipping_last_name}`,
    order.shipping_address_line1,
    order.shipping_address_line2,
    order.shipping_city,
    `${order.shipping_state} ${order.shipping_postal_code}`,
    order.shipping_country,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');

const getOrder = defineTool({
  name: 'get_order',
  title: 'One order',
  description:
    'Shows one order: what was bought, what was paid, and where it has got to. ' +
    'Takes the whole order number, or the id at the end of its admin link. To find an order by part of its number, use ' +
    'list_orders with a search. Prices and names are as they were when it was sold. ' +
    'It cannot change, release, refund or cancel an order: `admin_url` opens the page that can.',
  example: 'What’s in order BCA-1016, and has it shipped?',
  scope: 'orders:read',
  writes: false,
  idempotent: true,
  input: z.object({
    order: z.string().trim().min(1).max(80).describe('Order number, such as BCA-1016, or id'),
  }),
  output: z.object({
    time_zone: timeZone,
    ...orderSummary.pick({
      order_number: true, placed_at: true, status: true, late: true, days_since_placed: true, hold_reason: true,
      not_in_shipstation: true, entered_by_hand: true, admin_url: true,
    }).shape,
    customer: z.object({
      name: shopper,
      email: shopper.optional(),
      phone: shopper.optional(),
      ships_to: shopper.optional(),
      note: shopper.optional(),
    }),
    merchant_note: z.string().nullable().optional().describe('Written by whoever added the order by hand'),
    customer_details: customerDetails,
    lines: z.array(
      z.object({
        product: z.string(),
        options: z.string().nullable().describe('For example “Size: L, Color: Black”'),
        sku: z.string(),
        quantity: z.number().int(),
        unit_price: moneySchema,
        line_total: moneySchema,
        admin_url: z.string().nullable().describe('The product, or null when it no longer exists'),
      })
    ),
    lines_not_shown: z.number().int(),
    totals: z.object({
      subtotal: moneySchema,
      discount: moneySchema,
      coupon: z.string().nullable(),
      shipping: moneySchema,
      tax: moneySchema,
      total: moneySchema,
    }),
    payment: z.object({
      status: z.string().nullable(),
      method: z.string().nullable(),
      refunded: moneySchema,
      outside_rebelshops: z.boolean().describe('The merchant was paid directly, not through the store’s checkout'),
    }),
    shipping: z.object({
      method: z.string().nullable().describe('“pickup” is collected, and “none” has nothing to ship'),
      shipped_at: z.string().nullable(),
      tracking_number: z.string().nullable(),
      carrier: z.string().nullable(),
    }),
  }),
  async run(context, input) {
    const id = await findOrderId(context.store.id, input.order);
    const found = id ? await readOrder(context.store.id, id) : null;
    if (!found) {
      throw new ToolError('This store has no order with that number. list_orders with a search finds one by part of its number.');
    }
    const { order, items, coupon } = found;
    const amount = (value: string | number | null) => money(toCents(value), order.currency || context.store.currency);
    const byHand = order.source === 'manual';

    return {
      data: {
        time_zone: TIME_ZONE,
        order_number: order.order_number,
        placed_at: new Date(order.created_at).toISOString(),
        status: order.status,
        late: order.is_ageing,
        days_since_placed: order.age_days,
        hold_reason: order.is_held ? clip(order.fulfillment_hold_reason, 500) : null,
        not_in_shipstation: order.not_in_shipstation,
        entered_by_hand: byHand,
        customer: {
          name: customerName(context, order.customer_first_name, order.customer_last_name),
          ...(canSeeCustomers(context) && {
            email: contact(order.customer_email),
            phone: contact(order.customer_phone),
            ships_to: contact(addressOf(order), 600),
            note: byHand ? null : contact(order.notes, 1000),
          }),
        },
        // Behind the same permission: it is the merchant's text, but it is about the shopper.
        ...(canSeeCustomers(context) && { merchant_note: byHand ? clip(order.notes, 1000) : null }),
        customer_details: customerNote(context),
        lines: items.slice(0, MAX_LINES).map((line) => ({
          product: clip(line.name) ?? clipSku(line.sku),
          options: clip(describeLineVariant(line.variantTitle, line.variantOptions)),
          sku: clipSku(line.sku),
          quantity: line.quantity,
          unit_price: amount(line.unitPrice),
          line_total: amount(line.lineTotal),
          admin_url: line.productExists ? adminUrl(context, 'products', line.productId) : null,
        })),
        lines_not_shown: Math.max(0, items.length - MAX_LINES),
        totals: {
          subtotal: amount(order.subtotal),
          discount: amount(order.discount_amount),
          coupon: clip(coupon?.code),
          shipping: amount(order.shipping_amount),
          tax: amount(order.tax_amount),
          total: amount(order.total_amount),
        },
        payment: {
          status: order.payment_status,
          method: order.payment_method,
          refunded: amount(order.refunded_amount),
          outside_rebelshops: byHand,
        },
        shipping: {
          method: clip(order.shipping_method, 100),
          shipped_at: order.shipped_at ? new Date(order.shipped_at).toISOString() : null,
          tracking_number: clip(order.tracking_number),
          carrier: clip(order.carrier, 100),
        },
        admin_url: adminUrl(context, 'orders', order.id),
      },
    };
  },
});

/** Reading orders, and marking them as read. */
export const orderTools: readonly ToolDefinition[] = [listNewOrders, markReviewed, findOrders, getOrder];
