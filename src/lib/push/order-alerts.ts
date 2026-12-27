/**
 * Tells a merchant's phone about an order.
 *
 * Queued like the shopper's email, and for the same reason: Apple being slow must not hold up a paid
 * checkout. Orders are written here when the shopper pays, so an alert waits for no ShipStation sync.
 */

import { db } from '@/lib/database/connection';
import { formatMoney, toCents } from '@/lib/billing/money';
import { describeLineVariant, NOT_IN_SHIPSTATION_SQL, type LineOption } from '@/lib/services/orders';
import { getApnsConfig, sendPush, type ApnsConfig, type PushMessage, type PushOutcome, type PushTarget } from './apns';

/** `new_order` when a shopper pays; `not_sent` when ShipStation did not take the order. */
export type OrderAlertKind = 'new_order' | 'not_sent';

/** Which alert for which order. */
export interface OrderAlertJob {
  order_id: string;
  store_id: string;
  kind: OrderAlertKind;
}

/** A sale from the day before yesterday is not news. */
const MAX_AGE_HOURS = 24;

/**
 * Queue an alert. The caller must be draining the store's queue, or schedule a drain.
 *
 * @param job - Which alert.
 * @returns Nothing. Never throws: a paid order may not fail over an alert.
 */
export async function enqueueOrderAlert(job: OrderAlertJob): Promise<void> {
  try {
    // Lazy: the queue imports this module to run the job.
    const { jobQueueService } = await import('@/lib/services/jobQueueService');
    await jobQueueService.addJob('merchant_alert', { ...job }, 'high', undefined, {
      storeId: job.store_id,
      dedupeKey: `merchant-alert:${job.order_id}:${job.kind}`,
    });
  } catch (error) {
    console.error(
      `Could not queue the ${job.kind} alert for order ${job.order_id}:`,
      error instanceof Error ? error.message : 'unknown error'
    );
  }
}

type AlertRow = {
  order_number: string;
  total_amount: string;
  currency: string | null;
  store_name: string;
  owner_id: string;
  show_details: boolean;
  order_problems: boolean;
  muted: boolean;
  stale: boolean;
  not_in_shipstation: boolean;
};

type LineRow = {
  product_name: string;
  variant_title: string | null;
  variant_options: LineOption[] | null;
  quantity: number;
};

/**
 * Word an alert. It shows on a locked phone, so it never names the shopper or their address.
 *
 * @param job - Which alert.
 * @param order - The order and its store.
 * @param lines - What was bought.
 * @returns The message.
 */
export function describeAlert(
  job: OrderAlertJob,
  order: Pick<AlertRow, 'order_number' | 'total_amount' | 'currency' | 'store_name' | 'show_details'>,
  lines: readonly LineRow[]
): PushMessage {
  const shared = {
    title: order.store_name,
    threadId: job.store_id,
    collapseId: `${job.kind}:${job.order_id}`,
    data: { storeId: job.store_id, orderId: job.order_id },
  };
  if (job.kind === 'not_sent') {
    return {
      ...shared,
      subtitle: "An order isn't in ShipStation",
      body: order.show_details ? `Open ${order.order_number} to send it again.` : 'Open it to send it again.',
    };
  }
  if (!order.show_details || lines.length === 0) return { ...shared, body: 'New order' };

  const first = lines[0];
  const variant = describeLineVariant(first.variant_title, first.variant_options);
  const more = lines.reduce((count, line) => count + line.quantity, 0) - first.quantity;
  return {
    ...shared,
    subtitle: `New order for ${formatMoney(toCents(order.total_amount), order.currency ?? 'USD')}`,
    body:
      `${first.quantity > 1 ? `${first.quantity} × ` : ''}${first.product_name}` +
      `${variant ? `, ${variant}` : ''}${more > 0 ? ` and ${more} more` : ''}`,
  };
}

/** Collaborators, replaceable in tests. */
export interface OrderAlertDeps {
  config: ApnsConfig | null;
  send: (config: ApnsConfig, targets: readonly PushTarget[], message: PushMessage) => Promise<Map<string, PushOutcome>>;
}

/**
 * Send one queued alert.
 *
 * @param job - Which alert.
 * @param deps - Collaborators, for tests.
 * @returns True when there is nothing left to do, whether it was sent or no longer applies.
 * @throws {Error} When Apple did not take it for some phone, so the queue retries that phone.
 */
export async function processOrderAlertJob(
  job: OrderAlertJob,
  deps: OrderAlertDeps = { config: getApnsConfig(), send: sendPush }
): Promise<boolean> {
  if (!deps.config) return true;

  const { rows } = await db.query<AlertRow>(
    `SELECT o.order_number, o.total_amount, o.currency, s.store_name, s.owner_id,
            COALESCE(p.show_details, TRUE)   AS show_details,
            COALESCE(p.order_problems, TRUE) AS order_problems,
            EXISTS (SELECT 1 FROM push_muted_stores m
                     WHERE m.user_id = s.owner_id AND m.store_id = s.id) AS muted,
            o.created_at < LOCALTIMESTAMP - make_interval(hours => $3::int) AS stale,
            ${NOT_IN_SHIPSTATION_SQL} AS not_in_shipstation
       FROM orders o
       JOIN stores s ON s.id = o.store_id
       LEFT JOIN push_preferences p ON p.user_id = s.owner_id
      WHERE o.id = $1 AND o.store_id = $2`,
    [job.order_id, job.store_id, MAX_AGE_HOURS]
  );
  const order = rows[0];
  if (!order || order.stale) return true;
  // The store switch covers new orders. A stuck order has its own, so a paid one never waits unseen.
  if (job.kind === 'new_order' ? order.muted : !order.order_problems || !order.not_in_shipstation) return true;

  const devices = await db.query<PushTarget & Record<string, unknown>>(
    `SELECT d.id, d.token, d.environment
       FROM push_devices d
       JOIN auth_sessions se ON se.id = d.session_id AND se.expires_at > now()
      WHERE d.user_id = $1
        AND NOT EXISTS (SELECT 1 FROM push_deliveries sent
                         WHERE sent.order_id = $2 AND sent.kind = $3 AND sent.device_id = d.id)`,
    [order.owner_id, job.order_id, job.kind]
  );
  if (devices.rows.length === 0) return true;

  const lines = await db.query<LineRow>(
    `SELECT product_name, variant_title, variant_options, quantity FROM order_items
      WHERE order_id = $1 AND store_id = $2 ORDER BY created_at, id`,
    [job.order_id, job.store_id]
  );
  const outcomes = await deps.send(deps.config, devices.rows, describeAlert(job, order, lines.rows));

  const having = (wanted: PushOutcome): string[] =>
    [...outcomes].filter(([, outcome]) => outcome === wanted).map(([id]) => id);
  await db.query(
    `INSERT INTO push_deliveries (order_id, kind, device_id, store_id)
     SELECT $1, $2, d.id, $3 FROM push_devices d WHERE d.id = ANY($4::uuid[])
     ON CONFLICT DO NOTHING`,
    [job.order_id, job.kind, job.store_id, having('sent')]
  );
  await db.query('DELETE FROM push_devices WHERE id = ANY($1::uuid[])', [having('gone')]);

  const failed = having('failed').length;
  if (failed > 0) throw new Error(`${failed} phone(s) could not be reached`);
  return true;
}

/**
 * Queue a "not in ShipStation" alert if that is how a push just ended.
 *
 * Called by the queue only. When the merchant pressed Send they are looking at the result already.
 *
 * @param orderId - The order that was pushed.
 * @param storeId - Its store.
 * @returns Nothing. Never throws.
 */
export async function alertIfNotSent(orderId: string, storeId: string): Promise<void> {
  try {
    const { rows } = await db.query<{ fulfillment_sync_status: string | null }>(
      'SELECT fulfillment_sync_status FROM orders WHERE id = $1 AND store_id = $2',
      [orderId, storeId]
    );
    if (rows[0]?.fulfillment_sync_status !== 'failed') return;
    await enqueueOrderAlert({ order_id: orderId, store_id: storeId, kind: 'not_sent' });
  } catch (error) {
    console.error(`Could not check order ${orderId}:`, error instanceof Error ? error.message : 'unknown error');
  }
}
