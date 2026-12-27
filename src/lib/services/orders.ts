/**
 * Order reporting primitives shared by the admin orders API and the dashboard.
 *
 * Everything here exists because the same three decisions were about to be
 * re-made in four places and get made differently each time:
 *
 * 1. **What counts as revenue.** `status = 'completed'` — the filter the
 *    dashboard shipped with — discards every shipped, processing and pending
 *    order, which for the seeded store is 61% of booked value. A merchant does
 *    not think an order they shipped last Tuesday is not revenue. The rule is
 *    `status <> 'cancelled'`; {@link ORDER_REVENUE_STATUSES} is that rule.
 *
 * 2. **What counts as unshipped.** `pending` and `processing`: money taken,
 *    nothing out the door. This is the bucket that needs action on a Monday.
 *
 * 3. **What counts as late.** {@link AGEING_THRESHOLD_DAYS}. Anything unshipped
 *    older than this is a customer who is about to email you.
 */

/** Every status an order row can carry, in workflow order. */
export const ORDER_STATUSES: readonly string[] = [
  'pending',
  'processing',
  'shipped',
  'completed',
  'cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Money taken but nothing dispatched. The orders that need a human today.
 */
export const ORDER_UNSHIPPED_STATUSES: readonly OrderStatus[] = ['pending', 'processing'];

/**
 * Statuses that count as booked revenue: everything that was not cancelled.
 *
 * Kept as a list as well as the `<> 'cancelled'` predicate so callers that need
 * an `= ANY()` binding do not hand-roll the set.
 */
export const ORDER_REVENUE_STATUSES: readonly OrderStatus[] = [
  'pending',
  'processing',
  'shipped',
  'completed',
];

/**
 * Days an order may sit unshipped before the admin calls it out.
 *
 * Seven working days is generous for a store whose pitch is same-week
 * shipping, and it is short enough that the five 61-to-73-day-old orders in the
 * seeded store are impossible to miss rather than merely present in a list.
 */
export const AGEING_THRESHOLD_DAYS = 7;

/**
 * SQL: a paid order held back from fulfilment until the merchant releases it. Expects `orders o`.
 *
 * Held is its own state, not a failed send: nothing may retry it, and only the release route clears
 * it. A cancelled, refunded or already dispatched order is no longer waiting on anyone.
 */
export const ORDER_HELD_SQL = `(
  o.fulfillment_hold_reason IS NOT NULL
  AND o.fulfillment_hold_released_at IS NULL
  AND o.status IN ('pending', 'processing')
  AND o.payment_status IS DISTINCT FROM 'refunded'
)`;

/** SQL: a parcel goes out for this order. Collected orders and ones with nothing to send have none. Expects `orders o`. */
export const ORDER_IS_SENT_SQL = `(o.shipping_method IS NULL OR o.shipping_method NOT IN ('pickup', 'none'))`;

/**
 * SQL: a paid order that should be in the merchant's ShipStation and is not. Expects `orders o`.
 *
 * Covers a failed push, an order placed before ShipStation was connected, and one stuck in the queue.
 * A held order is left out: it is not there on purpose. A released one gets the same grace period as a
 * new one before it counts. Only stores with a live connection qualify: for the rest there is nowhere for the order to be.
 */
export const NOT_IN_SHIPSTATION_SQL = `(
  o.status IN ('pending', 'processing')
  AND o.payment_status IN ('paid', 'partially_refunded')
  AND o.shipstation_shipment_id IS NULL
  AND (o.fulfillment_sync_status IN ('failed', 'not_applicable')
       OR GREATEST(o.created_at, o.fulfillment_hold_released_at::timestamp)
          < LOCALTIMESTAMP - INTERVAL '15 minutes')
  AND NOT (o.fulfillment_hold_reason IS NOT NULL AND o.fulfillment_hold_released_at IS NULL)
  AND ${ORDER_IS_SENT_SQL}
  AND EXISTS (
    SELECT 1 FROM store_integrations si
     WHERE si.store_id = o.store_id
       AND si.integration_type = 'shipstation'
       AND si.is_active = true
       AND si.has_credentials
  )
)`;

/**
 * SQL: the order holds at least one product shoppers can still buy. Expects `orders o`.
 *
 * One active line is enough. Leaving out a mixed order would hide something the merchant still sells.
 */
export const ORDER_HAS_ACTIVE_PRODUCT_SQL = `EXISTS (
  SELECT 1
    FROM order_items active_line
    JOIN products active_product
      ON active_product.id = active_line.product_id AND active_product.store_id = o.store_id
   WHERE active_line.order_id = o.id
     AND active_line.store_id = o.store_id
     AND active_product.is_active
)`;

/**
 * The list projection. Age is computed in SQL rather than in the browser so
 * that "73 days" is the database's answer and not a timezone-dependent
 * subtraction done on a serialised date.
 */
export const ORDER_LIST_SELECT = `
  SELECT
    o.id,
    o.order_number,
    o.status,
    o.fulfillment_status,
    o.payment_status,
    o.customer_first_name,
    o.customer_last_name,
    o.customer_email,
    o.shipping_city,
    o.shipping_state,
    o.total_amount,
    o.refunded_amount,
    o.discount_amount,
    o.tracking_number,
    o.tracking_url,
    o.carrier,
    o.created_at,
    o.shipped_at,
    o.source,
    o.shipping_method,
    o.currency,
    ${NOT_IN_SHIPSTATION_SQL} AS not_in_shipstation,
    ${ORDER_HELD_SQL} AS is_held,
    o.fulfillment_hold_reason,
    (CURRENT_DATE - o.created_at::date) AS age_days,
    COALESCE(SUM(oi.quantity), 0)       AS item_count
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
`;

/** A row as returned by {@link ORDER_LIST_SELECT}. */
export interface OrderListRow {
  [key: string]: unknown;
  id: string;
  order_number: string;
  status: string;
  fulfillment_status: string | null;
  payment_status: string | null;
  customer_first_name: string;
  customer_last_name: string;
  customer_email: string;
  shipping_city: string;
  shipping_state: string;
  total_amount: string;
  refunded_amount: string;
  discount_amount: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  carrier: string | null;
  created_at: Date | string;
  shipped_at: Date | string | null;
  source: 'checkout' | 'manual';
  shipping_method: string | null;
  currency: string | null;
  not_in_shipstation: boolean;
  is_held: boolean;
  fulfillment_hold_reason: string | null;
  age_days: string | number;
  item_count: string | number;
}

/** The list shape the admin UI consumes. */
export interface AdminOrderListItem {
  id: string;
  orderNumber: string;
  status: string;
  fulfillmentStatus: string | null;
  paymentStatus: string | null;
  customerName: string;
  customerEmail: string;
  destination: string;
  totalAmount: number;
  refundedAmount: number;
  discountAmount: number;
  trackingNumber: string | null;
  trackingUrl: string | null;
  carrier: string | null;
  createdAt: string;
  shippedAt: string | null;
  /** `manual` was entered by hand and paid outside RebelShops. */
  source: 'checkout' | 'manual';
  /** `pickup` and `none` never ship. Anything else is the rate that was chosen. */
  shippingMethod: string | null;
  ageDays: number;
  itemCount: number;
  /** Unshipped and past {@link AGEING_THRESHOLD_DAYS}. Drives the row warning. */
  isAgeing: boolean;
  /** Paid and unshipped, but ShipStation does not have it. See {@link NOT_IN_SHIPSTATION_SQL}. */
  notInShipStation: boolean;
  /** Why the order is held back, or null when it is not. See {@link ORDER_HELD_SQL}. */
  holdReason: string | null;
}

/**
 * Normalise a database row into the shape the list renders.
 *
 * @param row - A row from {@link ORDER_LIST_SELECT}.
 * @returns The camel-cased, number-coerced list item.
 */
export function mapOrderListRow(row: OrderListRow): AdminOrderListItem {
  const ageDays = Number(row.age_days) || 0;
  const unshipped = ORDER_UNSHIPPED_STATUSES.includes(row.status as OrderStatus);

  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    fulfillmentStatus: row.fulfillment_status,
    paymentStatus: row.payment_status,
    customerName: `${row.customer_first_name} ${row.customer_last_name}`.trim(),
    customerEmail: row.customer_email,
    destination: [row.shipping_city, row.shipping_state].filter(Boolean).join(', '),
    totalAmount: parseFloat(row.total_amount || '0'),
    refundedAmount: parseFloat(row.refunded_amount || '0'),
    discountAmount: parseFloat(row.discount_amount || '0'),
    trackingNumber: row.tracking_number,
    trackingUrl: row.tracking_url,
    carrier: row.carrier,
    createdAt: new Date(row.created_at).toISOString(),
    shippedAt: row.shipped_at ? new Date(row.shipped_at).toISOString() : null,
    source: row.source,
    shippingMethod: row.shipping_method,
    ageDays,
    itemCount: Number(row.item_count) || 0,
    isAgeing: unshipped && ageDays > AGEING_THRESHOLD_DAYS,
    notInShipStation: row.not_in_shipstation === true,
    holdReason: row.is_held === true ? row.fulfillment_hold_reason : null,
  };
}

/** One chosen option on an order line, as `order_items.variant_options` stores it. */
export interface LineOption {
  name: string;
  value: string;
}

/**
 * Say which variant an order line sold.
 *
 * Reads the snapshot on the line, never the catalogue, so it still says what was bought after the
 * variant has been renamed or deleted.
 *
 * @param title - `order_items.variant_title`.
 * @param options - `order_items.variant_options`.
 * @returns For example `Size: L, Color: Black`, or null for a product with no choices.
 */
export function describeLineVariant(title: string | null, options?: LineOption[] | null): string | null {
  const chosen = (options ?? []).map((option) => `${option.name}: ${option.value}`).join(', ');
  return chosen || (title && title !== 'Default Title' ? title : null);
}

/**
 * Gross profit over a window, from data the store already has.
 *
 * Two things about this query are deliberate and were wrong before it existed:
 *
 * - **`o.status <> 'cancelled'`**, not `= 'completed'`. See above.
 * - **`COALESCE(oi.unit_cost, p.cost_price)`**. Migration 023 snapshots the
 *   cost onto the line at order time; the fallback covers rows written before
 *   it whose product had no cost on file. Without the snapshot a supplier
 *   price change silently rewrites every historical margin in the admin.
 *
 * Verified against:
 * ```sql
 * SELECT SUM(oi.quantity*oi.unit_price)                      AS revenue,
 *        SUM(oi.quantity*oi.unit_cost)                       AS cogs,
 *        SUM(oi.quantity*(oi.unit_price-oi.unit_cost))       AS gross_profit
 *   FROM order_items oi JOIN orders o ON o.id = oi.order_id
 *  WHERE o.store_id = '650e8400-e29b-41d4-a716-446655440001'
 *    AND o.status <> 'cancelled';
 * -- revenue 5358.00 | cogs 2972.01 | gross_profit 2385.99 | margin 44.5%
 * ```
 *
 * `$1` store id, `$2` inclusive window start (or NULL for all time), `$3`
 * exclusive window end (or NULL for "up to now").
 */
export const GROSS_PROFIT_QUERY = `
  SELECT
    COALESCE(SUM(oi.quantity * oi.unit_price), 0)                    AS revenue,
    COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, p.cost_price)), 0)
                                                                     AS cogs,
    COALESCE(SUM(oi.quantity * (oi.unit_price - COALESCE(oi.unit_cost, p.cost_price))), 0)
                                                                     AS gross_profit,
    COUNT(DISTINCT o.id)                                             AS order_count,
    COALESCE(SUM(oi.quantity), 0)                                    AS units
  FROM order_items oi
  JOIN orders   o ON o.id = oi.order_id
  JOIN products p ON p.id = oi.product_id
  WHERE o.store_id = $1
    AND o.status <> 'cancelled'
    AND ($2::timestamp IS NULL OR o.created_at >= $2::timestamp)
    AND ($3::timestamp IS NULL OR o.created_at <  $3::timestamp)
`;

/** A row from {@link GROSS_PROFIT_QUERY}. */
export interface GrossProfitRow {
  [key: string]: unknown;
  revenue: string;
  cogs: string;
  gross_profit: string;
  order_count: string;
  units: string;
}

/** The profit shape the dashboard renders. */
export interface GrossProfitPeriod {
  revenue: number;
  cogs: number;
  grossProfit: number;
  /** Gross profit as a share of **revenue**, never of cost. See below. */
  marginPct: number;
  orderCount: number;
  units: number;
}

/**
 * Turn a {@link GROSS_PROFIT_QUERY} row into a period summary.
 *
 * `marginPct` divides by revenue. The valuation report used to divide by cost
 * and call the result "margin", which is how a 49.3% margin was displayed as
 * 97.3% and why rows read 108% and 117% — a margin above 100% is
 * arithmetically impossible and was the tell.
 *
 * @param row - A row from {@link GROSS_PROFIT_QUERY}, possibly undefined.
 * @returns The period summary, zeroed when there are no rows.
 */
export function mapGrossProfitRow(row: GrossProfitRow | undefined): GrossProfitPeriod {
  const revenue = parseFloat(row?.revenue || '0');
  const cogs = parseFloat(row?.cogs || '0');
  const grossProfit = parseFloat(row?.gross_profit || '0');

  return {
    revenue,
    cogs,
    grossProfit,
    marginPct: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
    orderCount: parseInt(row?.order_count || '0', 10),
    units: parseInt(row?.units || '0', 10),
  };
}

/**
 * Percentage change between two periods, guarding the zero-baseline case.
 *
 * @param current - This period's figure.
 * @param prior - The prior period's figure.
 * @returns The delta as a percentage, or `null` when there is no baseline to
 *   compare against — rendering "+∞%" or "+100%" off a zero prior period is
 *   the kind of confident nonsense this pass is removing.
 */
export function periodDelta(current: number, prior: number): number | null {
  if (prior === 0) return null;
  return ((current - prior) / Math.abs(prior)) * 100;
}
