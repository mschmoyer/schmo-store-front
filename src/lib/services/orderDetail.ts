/** Reading one order with its lines, for the admin's order page and a connected assistant. */

import { db } from '@/lib/database/connection';
import {
  AGEING_THRESHOLD_DAYS,
  NOT_IN_SHIPSTATION_SQL,
  ORDER_HELD_SQL,
  ORDER_UNSHIPPED_STATUSES,
  type LineOption,
  type OrderStatus,
} from './orders';

/** Every column of the order, with the ones that need a type spelled out. */
interface OrderRow {
  [key: string]: unknown;
  id: string;
  order_number: string;
  status: string;
  payment_status: string | null;
  payment_method: string | null;
  source: 'checkout' | 'manual';
  currency: string | null;
  customer_first_name: string;
  customer_last_name: string;
  customer_email: string;
  customer_phone: string | null;
  shipping_first_name: string;
  shipping_last_name: string;
  shipping_address_line1: string;
  shipping_address_line2: string | null;
  shipping_city: string;
  shipping_state: string;
  shipping_postal_code: string;
  shipping_country: string | null;
  shipping_method: string | null;
  subtotal: string;
  tax_amount: string | null;
  shipping_amount: string | null;
  discount_amount: string | null;
  total_amount: string;
  refunded_amount: string;
  tracking_number: string | null;
  carrier: string | null;
  notes: string | null;
  fulfillment_hold_reason: string | null;
  not_in_shipstation: boolean;
  is_held: boolean;
  created_at: Date | string;
  shipped_at: Date | string | null;
}

/** An order as the admin shows it. */
export interface OrderDetail extends OrderRow {
  age_days: number;
  /** Unshipped for more than `ageing_threshold_days`. */
  is_ageing: boolean;
  ageing_threshold_days: number;
}

/** One line. Everything but `productExists` and a missing cost is what was sold, not what the product is now. */
export interface OrderDetailLine {
  id: string;
  productId: string;
  sku: string;
  name: string;
  variantTitle: string | null;
  variantOptions: LineOption[];
  imageUrl: string | null;
  unitPrice: number;
  unitCost: number | null;
  quantity: number;
  lineTotal: number;
  discountAmount: number;
  lineProfit: number | null;
  productExists: boolean;
  marginPct: number | null;
}

/** The coupon used on an order. */
export interface OrderDetailCoupon {
  code: string;
  discountAmount: number;
  usedAt: string;
}

/** One line of the order, with its cost snapshot resolved. */
interface OrderItemRow {
  [key: string]: unknown;
  id: string;
  product_id: string;
  product_sku: string;
  product_name: string;
  variant_title: string | null;
  variant_options: LineOption[] | null;
  product_image_url: string | null;
  unit_price: string;
  unit_cost: string | null;
  quantity: number;
  total_price: string;
  discount_amount: string | null;
  product_exists: boolean;
}

/**
 * Find an order by what a person calls it.
 *
 * @param storeId - The tenant.
 * @param reference - An order number, in any letter case and with or without a `#`, or an id.
 * @returns The order's id, or null when this store has no such order.
 */
export async function findOrderId(storeId: string, reference: string): Promise<string | null> {
  const wanted = reference.trim().replace(/^#/, '');
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM orders
      WHERE store_id = $1 AND (lower(order_number) = lower($2::text) OR id::text = lower($2::text))
      ORDER BY (order_number = $2::text) DESC, id LIMIT 1`,
    [storeId, wanted]
  );
  return rows[0]?.id ?? null;
}

/**
 * Read one order.
 *
 * Per-line profit uses `COALESCE(oi.unit_cost, p.cost_price)` — the cost
 * snapshot written by migration 023, falling back to the product's current
 * cost for lines predating it.
 *
 * @param storeId - The tenant. Checked as well as the id, so an order cannot be read by guessing a uuid.
 * @param orderId - The order.
 * @returns The order, its lines and its coupon, or null when it is not this store's.
 */
export async function readOrder(
  storeId: string,
  orderId: string
): Promise<{ order: OrderDetail; items: OrderDetailLine[]; coupon: OrderDetailCoupon | null } | null> {
  const orderResult = await db.query<OrderRow & { age_days: string | number }>(
    `SELECT o.*, (CURRENT_DATE - o.created_at::date) AS age_days,
            ${NOT_IN_SHIPSTATION_SQL} AS not_in_shipstation,
            ${ORDER_HELD_SQL} AS is_held
       FROM orders o
      WHERE o.id = $1 AND o.store_id = $2`,
    [orderId, storeId]
  );
  const order = orderResult.rows[0];
  if (!order) return null;

  const [itemsResult, couponResult] = await Promise.all([
    db.query<OrderItemRow>(
      `SELECT
         oi.id,
         oi.product_id,
         oi.product_sku,
         oi.product_name,
         oi.variant_title,
         oi.variant_options,
         oi.product_image_url,
         oi.unit_price,
         COALESCE(oi.unit_cost, p.cost_price) AS unit_cost,
         oi.quantity,
         oi.total_price,
         oi.discount_amount,
         (p.id IS NOT NULL) AS product_exists
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id AND p.store_id = oi.store_id
      WHERE oi.order_id = $1 AND oi.store_id = $2
      ORDER BY oi.product_name, oi.variant_title, oi.id`,
      [orderId, storeId]
    ),
    db.query<{ code: string; discount_amount: string; used_at: Date | string }>(
      `SELECT c.code, cu.discount_amount, cu.used_at
         FROM coupon_usage cu
         JOIN coupons c ON c.id = cu.coupon_id
        WHERE cu.order_id = $1 AND cu.store_id = $2`,
      [orderId, storeId]
    ),
  ]);

  const ageDays = Number(order.age_days) || 0;
  const coupon = couponResult.rows[0];
  return {
    order: {
      ...order,
      age_days: ageDays,
      is_ageing:
        ORDER_UNSHIPPED_STATUSES.includes(order.status as OrderStatus) && ageDays > AGEING_THRESHOLD_DAYS,
      ageing_threshold_days: AGEING_THRESHOLD_DAYS,
    },
    items: itemsResult.rows.map(toLine),
    coupon: coupon
      ? {
          code: coupon.code,
          discountAmount: parseFloat(coupon.discount_amount || '0'),
          usedAt: new Date(coupon.used_at).toISOString(),
        }
      : null,
  };
}

/**
 * Work out what a line made.
 *
 * @param row - The stored line.
 * @returns The line, with its margin on revenue, not on cost.
 */
function toLine(row: OrderItemRow): OrderDetailLine {
  const unitPrice = parseFloat(row.unit_price || '0');
  const unitCost = row.unit_cost === null ? null : parseFloat(row.unit_cost);
  const quantity = Number(row.quantity) || 0;
  const lineTotal = parseFloat(row.total_price || '0');
  const lineProfit = unitCost === null ? null : (unitPrice - unitCost) * quantity;

  return {
    id: row.id,
    productId: row.product_id,
    sku: row.product_sku,
    name: row.product_name,
    variantTitle: row.variant_title,
    variantOptions: row.variant_options ?? [],
    imageUrl: row.product_image_url,
    unitPrice,
    unitCost,
    quantity,
    lineTotal,
    discountAmount: parseFloat(row.discount_amount || '0'),
    lineProfit,
    productExists: row.product_exists,
    marginPct: lineProfit !== null && lineTotal > 0 ? (lineProfit / lineTotal) * 100 : null,
  };
}
