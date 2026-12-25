/**
 * Queues and sends the shopper's order emails.
 *
 * Queued, so a mail outage cannot fail a paid checkout or a tracking sync. The job re-reads the order
 * when it runs, so one cancelled or relabelled in the meantime is not announced.
 */

import { db } from '@/lib/database/connection';
import { SHIPPING_OPTIONS } from '@/lib/billing/cart-pricing';
import { toCents } from '@/lib/billing/money';
import { describeLineVariant, type LineOption } from '@/lib/services/orders';
import { SITE_URL } from '@/lib/seo/siteUrl';
import { describeTracking, renderOrderEmail, type OrderEmailType } from './order-templates';
import { sendEmail } from './send';

/** Past this an email is confusing rather than helpful, as when an old order's tracking first syncs. */
export const ORDER_EMAIL_MAX_AGE_DAYS = 3;

/** Which email to send for which order. */
export interface OrderEmailJob {
  order_id: string;
  store_id: string;
  notification_type: OrderEmailType;
  /** For `shipped`: the parcel this is about. */
  tracking_number: string | null;
}

/**
 * Queue an email. The caller must be draining the store's queue, or schedule a drain.
 *
 * @param job - What to send.
 * @returns Nothing. Never throws: neither a paid order nor a tracking sync may fail over an email.
 */
export async function enqueueOrderEmail(job: OrderEmailJob): Promise<void> {
  try {
    // Lazy: the queue imports this module to run the job.
    const { jobQueueService } = await import('@/lib/services/jobQueueService');
    await jobQueueService.addJob('order_notification', { ...job }, 'medium', undefined, {
      storeId: job.store_id,
      dedupeKey: `order-email:${job.order_id}:${job.notification_type}:${job.tracking_number ?? ''}`,
    });
  } catch (error) {
    console.error(
      `Could not queue the ${job.notification_type} email for order ${job.order_id}:`,
      error instanceof Error ? error.message : 'unknown error'
    );
  }
}

/** The order, its store and its owner, as {@link processOrderEmailJob} reads them. */
type OrderEmailRow = {
  order_number: string;
  customer_email: string;
  status: string;
  payment_status: string;
  currency: string | null;
  subtotal: string;
  discount_amount: string | null;
  shipping_amount: string | null;
  tax_amount: string | null;
  total_amount: string;
  shipping_method: string | null;
  shipping_first_name: string | null;
  shipping_last_name: string | null;
  shipping_address_line1: string | null;
  shipping_address_line2: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  shipping_postal_code: string | null;
  shipping_country: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  carrier: string | null;
  store_name: string;
  store_slug: string;
  is_demo: boolean | null;
  owner_email: string | null;
  emails_shopper: boolean;
  stale: boolean;
  already_handled: boolean;
};

/**
 * Send one queued email.
 *
 * @param job - What to send.
 * @param fetchImpl - Injected fetch, for tests.
 * @returns True when there is nothing left to do, whether it was sent or no longer applies.
 * @throws {Error} When Resend did not accept it, so the queue retries.
 */
export async function processOrderEmailJob(
  job: OrderEmailJob,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const { order_id: orderId, store_id: storeId, notification_type: type } = job;
  const { rows } = await db.query<OrderEmailRow>(
    `SELECT o.*, s.store_name, s.store_slug, s.is_demo, u.email AS owner_email,
            (CASE WHEN $3 = 'shipped' THEN COALESCE(o.shipped_at, o.updated_at) ELSE o.created_at END)
              < LOCALTIMESTAMP - make_interval(days => $5::int) AS stale,
            EXISTS (SELECT 1 FROM shipment_notifications n
                     WHERE n.order_id = o.id AND n.notification_type = $3 AND n.email_sent
                       AND n.tracking_number IS NOT DISTINCT FROM $4::text) AS already_handled
       FROM orders o
       JOIN stores s ON s.id = o.store_id
       LEFT JOIN users u ON u.id = s.owner_id
      WHERE o.id = $1 AND o.store_id = $2`,
    [orderId, storeId, type, job.tracking_number, ORDER_EMAIL_MAX_AGE_DAYS]
  );
  const order = rows[0];
  if (!order || order.already_handled || order.stale || !order.customer_email) return true;
  // An order added by hand emails nobody unless the merchant asked. Checked here, the one way any of them goes out.
  if (!order.emails_shopper) return true;
  if (order.status === 'cancelled' || order.payment_status === 'refunded') return true;
  if (type === 'shipped' && (order.status !== 'shipped' || order.tracking_number !== job.tracking_number)) {
    return true;
  }

  const items = await db.query<{
    product_name: string;
    variant_title: string | null;
    variant_options: LineOption[] | null;
    quantity: number;
    total_price: string;
  }>(
    `SELECT product_name, variant_title, variant_options, quantity, total_price FROM order_items
      WHERE order_id = $1 AND store_id = $2 ORDER BY created_at, id`,
    [orderId, storeId]
  );

  // Demo stores belong to accounts nobody reads.
  const replyTo = order.is_demo ? undefined : order.owner_email ?? undefined;
  const line = (...parts: Array<string | null>) => parts.filter(Boolean).join(' ');
  const email = renderOrderEmail(type, {
    storeName: order.store_name,
    storeUrl: `${SITE_URL}/store/${order.store_slug}`,
    orderNumber: order.order_number,
    currency: order.currency ?? 'USD',
    items: items.rows.map((item) => ({
      name: item.product_name,
      variant: describeLineVariant(item.variant_title, item.variant_options),
      quantity: item.quantity,
      totalCents: toCents(item.total_price),
    })),
    subtotalCents: toCents(order.subtotal),
    discountCents: toCents(order.discount_amount),
    shippingCents: toCents(order.shipping_amount),
    taxCents: toCents(order.tax_amount),
    totalCents: toCents(order.total_amount),
    shippingMethod: SHIPPING_OPTIONS.find((option) => option.id === order.shipping_method)?.name ?? null,
    address: [
      line(order.shipping_first_name, order.shipping_last_name),
      order.shipping_address_line1,
      order.shipping_address_line2,
      line(order.shipping_city && `${order.shipping_city},`, order.shipping_state, order.shipping_postal_code),
      order.shipping_country,
    ].filter((part): part is string => Boolean(part)),
    delivery: order.shipping_method === 'pickup' || order.shipping_method === 'none' ? order.shipping_method : 'ship',
    trackingNumber: order.tracking_number,
    ...describeTracking(order.carrier, order.tracking_number, order.tracking_url),
    canReply: replyTo !== undefined,
  });

  const result = await sendEmail(
    {
      ...email,
      to: order.customer_email,
      storeName: order.store_name,
      replyTo,
      idempotencyKey: `order-${orderId}-${type}-${job.tracking_number ?? 'none'}`,
    },
    fetchImpl
  );
  if (result === 'failed') throw new Error(`The ${type} email was not accepted by the mail provider`);

  await db.query(
    `INSERT INTO shipment_notifications
       (order_id, notification_type, sent_at, email_sent, email_error, tracking_number, carrier, tracking_url)
     SELECT o.id, $3, CASE WHEN $4 THEN LOCALTIMESTAMP END, $4, $5, $6, o.carrier, o.tracking_url
       FROM orders o WHERE o.id = $1 AND o.store_id = $2`,
    [orderId, storeId, type, result === 'sent', result === 'sent' ? null : 'Email is not configured', job.tracking_number]
  );
  return true;
}
