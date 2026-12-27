/**
 * Pushing a paid order to ShipStation, off the checkout critical path.
 *
 * Before: `POST /api/orders` tested credentials live, built a shipment, POSTed it, and only then
 * wrote the local order — so a slow response or a momentary 5xx from ShipStation returned
 * `SHIPMENT_CREATION_FAILED` and **lost the sale** (audit "order-push gap", P2). The customer had
 * paid; the merchant got nothing.
 *
 * After: the local order is written first and authoritatively, then a `job_queue` job pushes it to
 * ShipStation with the queue's retry and backoff. `orders.fulfillment_sync_status` carries
 * `pending → queued → pushed | failed`, so a push that never succeeds is a visible, retriable row
 * in the merchant's order list rather than a customer-facing checkout error.
 *
 * `create_sales_order: true` is what puts the shipment in the merchant's Orders tab, awaiting
 * shipment. Nothing here buys a label.
 *
 * **ShipStation does not de-duplicate.** Posting one `external_shipment_id` twice creates two orders
 * (verified live, 2026-12-23), so a timeout that hid a success would make the merchant ship twice.
 * Every attempt therefore looks for the order before creating it, and the POST itself is never
 * retried blind.
 */

import { publicMessage } from '@/lib/api/AdminApiError';
import { db } from '@/lib/database/connection';
import { jobQueueService } from '@/lib/services/jobQueueService';
import { shipStationFetch, type ShipStationFetchOptions } from './client';
import { SHIPPING_OPTIONS } from '@/lib/billing/cart-pricing';
import { ORDER_IS_SENT_SQL } from '@/lib/services/orders';
import type { ShipStationCredential } from './credential';
import { getIntegration } from './credentials';
import { syncWarehousesPage } from './sync';
import { toOunces } from './weight';

/** Recorded on an order that is collected in person or has nothing to send. */
const NEVER_SENT = 'Nothing ships for this order, so it does not go to ShipStation.';

/** Look-then-create rounds in one push. The queue adds its own, slower, retries on top. */
const PUSH_ATTEMPTS = 3;

/** First pause between rounds; doubles each time. */
const PUSH_RETRY_MS = 1_000;

/** Fulfilment push states stored on `orders.fulfillment_sync_status`. */
export type FulfillmentSyncStatus = 'pending' | 'queued' | 'pushed' | 'failed' | 'not_applicable' | 'on_hold';

/** Payload of a `shipstation_order_push` job. */
export interface OrderPushJobPayload extends Record<string, unknown> {
  order_id: string;
  store_id: string;
}

/** Injected network primitives, so every branch is testable without hitting the network. */
export type OrderPushNetworkOptions = Pick<
  ShipStationFetchOptions,
  'fetchImpl' | 'sleepImpl' | 'randomImpl' | 'maxAttempts' | 'baseDelayMs' | 'timeoutMs'
>;

/** The order fields needed to build a shipment. */
type OrderRowForPush = {
  id: string;
  store_id: string;
  order_number: string;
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
  shipping_amount: string | null;
  shipping_method: string | null;
  tax_amount: string | null;
  total_amount: string;
  status: string;
  payment_status: string | null;
  fulfillment_sync_status: string;
  fulfillment_hold_reason: string | null;
  shipstation_shipment_id: string | null;
  is_sent: boolean;
};

/** A line item on the order. */
type OrderItemRowForPush = {
  id: string;
  variant_title: string | null;
  product_sku: string | null;
  product_name: string;
  quantity: number;
  unit_price: string;
  product_id: string | null;
  weight: string | null;
  weight_unit: string | null;
  requires_shipping: boolean | null;
};

/** A ship-from address in V2 shape. */
interface ShipFrom {
  name: string;
  phone: string;
  email?: string;
  company_name?: string;
  address_line1: string;
  address_line2?: string;
  city_locality: string;
  state_province: string;
  postal_code: string;
  country_code: string;
  address_residential_indicator: 'yes' | 'no' | 'unknown';
}

/** Result of one push attempt. */
export interface OrderPushResult {
  ok: boolean;
  /** ShipStation's shipment id, when the push succeeded. */
  shipmentId?: string;
  error?: string;
  /** Set on success when the merchant still has something to fix, such as a missing weight. */
  warning?: string;
  /** True when the merchant has to release the order first. */
  held?: boolean;
  /** True when no parcel goes out for this order: it is collected, or there is nothing to send. */
  neverSent?: boolean;
  /** True when another attempt could plausibly succeed. */
  retryable?: boolean;
}

/**
 * Record the fulfilment push state on an order.
 *
 * @param orderId - Order UUID.
 * @param storeId - Owning store.
 * @param status - New state.
 * @param options - Shipment id on success, error text on failure.
 * @returns Nothing.
 */
export async function setFulfillmentSyncStatus(
  orderId: string,
  storeId: string,
  status: FulfillmentSyncStatus,
  options: { shipmentId?: string | null; error?: string | null; incrementAttempts?: boolean } = {}
): Promise<void> {
  // Every `$2` is cast to text. Postgres infers a placeholder's type from its
  // uses, and `$2` appears both assigned to `fulfillment_sync_status` (varchar)
  // and compared to the text literal `'pushed'` — two incompatible deductions,
  // which made every call throw `42P08 inconsistent types deduced for parameter
  // $2`. Because all six push call sites route through here, no order could ever
  // leave `pending`, and the merchant-visible "failed to reach ShipStation"
  // signal this function exists to record never fired. Pinning `$2` to text
  // removes the ambiguity; the varchar column accepts a text value implicitly.
  await db.query(
    `UPDATE orders
        SET fulfillment_sync_status = $2::text,
            fulfillment_sync_error = $3,
            shipstation_shipment_id = COALESCE($4, shipstation_shipment_id),
            shipstation_order_id = COALESCE($4, shipstation_order_id),
            fulfillment_pushed_at = CASE WHEN $2::text = 'pushed' THEN NOW() ELSE fulfillment_pushed_at END,
            fulfillment_sync_attempts = fulfillment_sync_attempts + CASE WHEN $5 THEN 1 ELSE 0 END,
            updated_at = NOW()
      WHERE id = $1 AND store_id = $6`,
    [
      orderId,
      status,
      options.error ?? null,
      options.shipmentId ?? null,
      options.incrementAttempts ?? false,
      storeId
    ]
  );
}

/**
 * Queue a paid order for delivery to ShipStation.
 *
 * **This is the function the Stripe webhook should call.** It is safe to call unconditionally: a
 * store with no active ShipStation integration marks the order `not_applicable` and enqueues
 * nothing, and a duplicate webhook delivery is absorbed by the job dedupe key. It never throws for
 * integration reasons, because losing a paid order to a fulfilment problem is exactly the failure
 * mode this whole change exists to remove.
 *
 * @param input - The order to push.
 * @returns Whether a job was enqueued, and why not when it was not.
 */
export async function enqueueOrderPush(input: {
  orderId: string;
  storeId: string;
}): Promise<{ enqueued: boolean; reason?: string }> {
  const { orderId, storeId } = input;

  try {
    const state = await readGate(orderId, storeId);
    if (state?.held) {
      await setFulfillmentSyncStatus(orderId, storeId, 'on_hold', { error: null });
      return { enqueued: false, reason: 'on_hold' };
    }
    if (state && !state.is_sent) {
      await setFulfillmentSyncStatus(orderId, storeId, 'not_applicable', { error: NEVER_SENT });
      return { enqueued: false, reason: 'never_sent' };
    }

    const integration = await getIntegration(storeId, { activeOnly: true });

    if (!integration?.credential) {
      await setFulfillmentSyncStatus(orderId, storeId, 'not_applicable', {
        error: 'No active ShipStation integration for this store'
      });
      return { enqueued: false, reason: 'no_integration' };
    }

    // Before the job exists: a quick worker may finish it before this function does, and "queued" written
    // afterwards would hide that the order was sent.
    await setFulfillmentSyncStatus(orderId, storeId, 'queued', { error: null });

    const jobId = await jobQueueService.addJob(
      'shipstation_order_push',
      { order_id: orderId, store_id: storeId } satisfies OrderPushJobPayload,
      'high',
      undefined,
      { storeId, dedupeKey: `order_push:${orderId}` }
    );

    return { enqueued: jobId !== null, reason: jobId === null ? 'already_queued' : undefined };
  } catch (error) {
    const message = publicMessage(error, 'This order could not be queued for ShipStation.');
    console.error(`Failed to enqueue ShipStation push for order ${orderId}:`, error);

    // Leave the order visible as needing attention rather than swallowing the problem.
    await setFulfillmentSyncStatus(orderId, storeId, 'failed', { error: message }).catch(() => undefined);
    return { enqueued: false, reason: 'enqueue_failed' };
  }
}

/**
 * What stops an order going to ShipStation, whatever queued it.
 *
 * @param orderId - Order UUID.
 * @param storeId - Owning store.
 * @returns Whether it is held, and whether a parcel goes out for it at all. Undefined when there is no such order.
 */
async function readGate(orderId: string, storeId: string): Promise<{ held: boolean; is_sent: boolean } | undefined> {
  const result = await db.query<{ held: boolean; is_sent: boolean }>(
    `SELECT (o.fulfillment_hold_reason IS NOT NULL AND o.fulfillment_hold_released_at IS NULL) AS held,
            ${ORDER_IS_SENT_SQL} AS is_sent
       FROM orders o WHERE o.id = $1 AND o.store_id = $2`,
    [orderId, storeId]
  );
  return result.rows[0];
}

/**
 * Resolve the ship-from address for a store.
 *
 * Prefers the integration's configured address, then the default `shipfroms` row, then any
 * `shipfroms` row. Returns null when the merchant has configured none — which is a real
 * configuration error and is reported as such, rather than being papered over with the
 * `123 Warehouse St, Anytown CA` placeholder the old code shipped to ShipStation.
 *
 * @param storeId - Store UUID.
 * @param configured - Ship-from stored on the integration configuration, if any.
 * @returns The address, or null.
 */
export async function resolveShipFrom(
  storeId: string,
  configured?: unknown
): Promise<ShipFrom | null> {
  if (isShipFrom(configured)) {
    return configured;
  }

  const result = await db.query<{
    name: string | null;
    phone: string | null;
    email: string | null;
    company_name: string | null;
    origin_address_line1: string | null;
    origin_address_line2: string | null;
    origin_city_locality: string | null;
    origin_state_province: string | null;
    origin_postal_code: string | null;
    origin_country_code: string | null;
    origin_residential_indicator: string | null;
  }>(
    `SELECT name, phone, email, company_name,
            origin_address_line1, origin_address_line2, origin_city_locality,
            origin_state_province, origin_postal_code, origin_country_code,
            origin_residential_indicator
       FROM shipfroms
      WHERE store_id = $1
      ORDER BY is_default DESC NULLS LAST, created_at ASC
      LIMIT 1`,
    [storeId]
  );

  const row = result.rows[0];
  if (!row?.origin_address_line1 || !row.origin_postal_code) {
    return null;
  }

  const indicator = row.origin_residential_indicator;

  return {
    name: row.name ?? 'Warehouse',
    phone: row.phone ?? '',
    email: row.email ?? undefined,
    company_name: row.company_name ?? undefined,
    address_line1: row.origin_address_line1,
    address_line2: row.origin_address_line2 ?? undefined,
    city_locality: row.origin_city_locality ?? '',
    state_province: row.origin_state_province ?? '',
    postal_code: row.origin_postal_code,
    country_code: row.origin_country_code ?? 'US',
    address_residential_indicator:
      indicator === 'yes' || indicator === 'no' ? indicator : 'unknown'
  };
}

/**
 * Type guard for a configured ship-from address.
 *
 * @param value - Untyped value from the integration configuration.
 * @returns True when it has the required fields.
 */
function isShipFrom(value: unknown): value is ShipFrom {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.address_line1 === 'string' &&
    typeof candidate.postal_code === 'string' &&
    typeof candidate.country_code === 'string'
  );
}

/**
 * Push one order to ShipStation.
 *
 * Exported separately from the job handler so it can be exercised directly in tests with an
 * injected fetch, covering every branch (success, 4xx, 429-then-success, body-level errors)
 * without mocking out the logic under test.
 *
 * @param orderId - Order UUID.
 * @param storeId - Store UUID; every query is scoped to it.
 * @param network - Injected network primitives.
 * @returns The outcome of the attempt.
 */
export async function pushOrderToShipStation(
  orderId: string,
  storeId: string,
  network: OrderPushNetworkOptions = {}
): Promise<OrderPushResult> {
  const orderResult = await db.query<OrderRowForPush>(
    `SELECT id, store_id, order_number, customer_email, customer_phone,
            shipping_first_name, shipping_last_name, shipping_address_line1,
            shipping_address_line2, shipping_city, shipping_state, shipping_postal_code,
            shipping_country, shipping_amount, shipping_method, tax_amount, total_amount,
            status, payment_status, fulfillment_sync_status, shipstation_shipment_id,
            CASE WHEN fulfillment_hold_released_at IS NULL THEN fulfillment_hold_reason END
              AS fulfillment_hold_reason,
            ${ORDER_IS_SENT_SQL} AS is_sent
       FROM orders o
      WHERE id = $1 AND store_id = $2`,
    [orderId, storeId]
  );

  const order = orderResult.rows[0];
  if (!order) {
    return { ok: false, error: 'Order not found for this store', retryable: false };
  }

  if (order.shipstation_shipment_id) {
    // Already pushed by an earlier delivery of the same job. Idempotent by construction.
    return { ok: true, shipmentId: order.shipstation_shipment_id };
  }

  if (order.status === 'cancelled' || order.payment_status === 'refunded') {
    return { ok: false, error: 'The order was cancelled or refunded', retryable: false };
  }

  // Checked here and not only when queueing, because this is the one door every push goes through.
  if (order.fulfillment_hold_reason) {
    return { ok: false, held: true, error: order.fulfillment_hold_reason, retryable: false };
  }

  if (!order.is_sent) return { ok: false, neverSent: true, error: NEVER_SENT, retryable: false };

  const integration = await getIntegration(storeId, { activeOnly: true });
  if (!integration?.credential) {
    return { ok: false, error: 'No active ShipStation integration', retryable: false };
  }

  const { credential } = integration;
  const configured = integration.configuration.shipFromAddress;
  let shipFrom = await resolveShipFrom(storeId, configured);
  if (!shipFrom) {
    // A store can take its first order before its first sync. Fetch the address rather than fail.
    try {
      await syncWarehousesPage(credential, storeId, network);
      shipFrom = await resolveShipFrom(storeId, configured);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      return { ok: false, error: `Could not read your ship-from address: ${message}`, retryable: true };
    }
  }
  if (!shipFrom) {
    return {
      ok: false,
      error:
        'No ship-from address. Add a Ship From Location with a full address in ShipStation, then send the order again.',
      retryable: false
    };
  }

  // What was sold, from the order itself. The catalogue is asked only for what the order does not
  // know: a weight nobody had entered yet, or anything on an order older than migration 047.
  const itemsResult = await db.query<OrderItemRowForPush>(
    `SELECT oi.id, oi.product_sku, oi.product_name, oi.variant_title, oi.quantity, oi.unit_price,
            oi.product_id,
            COALESCE(oi.weight, v.weight, CASE WHEN oi.variant_id IS NULL THEN p.weight END) AS weight,
            CASE WHEN oi.weight IS NOT NULL THEN oi.weight_unit
                 WHEN v.weight IS NOT NULL THEN v.weight_unit
                 ELSE p.weight_unit END AS weight_unit,
            COALESCE(oi.requires_shipping, p.requires_shipping) AS requires_shipping
       FROM order_items oi
       LEFT JOIN product_variants v ON v.id = oi.variant_id AND v.store_id = oi.store_id
       LEFT JOIN products p ON p.id = oi.product_id AND p.store_id = oi.store_id
      WHERE oi.order_id = $1 AND oi.store_id = $2
      ORDER BY oi.created_at ASC`,
    [orderId, storeId]
  );

  const { ounces, missing } = parcelWeight(itemsResult.rows);
  const service = SHIPPING_OPTIONS.find((option) => option.id === order.shipping_method)?.name;

  const payload = {
    shipments: [
      {
        external_shipment_id: order.order_number,
        ship_to: {
          name: `${order.shipping_first_name} ${order.shipping_last_name}`.trim(),
          phone: order.customer_phone ?? '',
          email: order.customer_email,
          address_line1: order.shipping_address_line1,
          ...(order.shipping_address_line2
            ? { address_line2: order.shipping_address_line2 }
            : {}),
          city_locality: order.shipping_city,
          state_province: order.shipping_state,
          postal_code: order.shipping_postal_code,
          country_code: order.shipping_country ?? 'US',
          address_residential_indicator: 'unknown' as const
        },
        ship_from: shipFrom,
        items: itemsResult.rows.map((item) => ({
          name: item.variant_title
            ? `${item.product_name} (${item.variant_title})`
            : item.product_name,
          sku: item.product_sku ?? item.product_id ?? undefined,
          quantity: item.quantity,
          unit_price: Number(item.unit_price),
          // The line's own id. Built from the SKU, two lines of one SKU would share it.
          external_order_item_id: `${order.order_number}-${item.id}`
        })),
        // V2 money fields are decimal dollars, which is how this database stores them. No /100
        // conversion here — that bug is specific to the legacy XML feed (P1-6).
        amount_paid: { currency: 'USD', amount: Number(order.total_amount) },
        shipping_paid: { currency: 'USD', amount: Number(order.shipping_amount ?? 0) },
        tax_paid: { currency: 'USD', amount: Number(order.tax_amount ?? 0) },
        // What the shopper chose and paid for. Without it an overnight order looks like any other.
        ...(service ? { requested_shipment_service: service } : {}),
        packages: [{ weight: { value: ounces, unit: 'ounce' as const } }],
        create_sales_order: true
      }
    ]
  };

  const warning = missing.length
    ? `Sent without a package weight, because ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} none. ` +
      'Enter the weight in ShipStation before buying a label.'
    : undefined;

  const sleep =
    network.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 1; ; attempt++) {
    let outcome = await findExistingShipment(credential, order, network);
    if (outcome === null) {
      outcome = await createShipment(credential, order.order_number, payload, network);
    }
    if (outcome.ok) return { ...outcome, warning };
    if (!outcome.retryable || attempt >= PUSH_ATTEMPTS) return outcome;
    await sleep(PUSH_RETRY_MS * 2 ** (attempt - 1));
  }
}

/**
 * Total an order's parcel weight.
 *
 * @param items - The order's lines, joined to their products.
 * @returns Ounces, and the SKUs with no weight. One unknown makes the total zero: ShipStation flags a
 *   missing weight, whereas a partial one looks finished and buys too little postage.
 */
export function parcelWeight(
  items: ReadonlyArray<
    Pick<
      OrderItemRowForPush,
      'product_sku' | 'product_name' | 'quantity' | 'weight' | 'weight_unit' | 'requires_shipping'
    >
  >
): { ounces: number; missing: string[] } {
  const missing: string[] = [];
  let total = 0;

  for (const item of items) {
    if (item.requires_shipping === false) continue;
    const each = toOunces(item.weight, item.weight_unit);
    if (each === null) missing.push(item.product_sku ?? item.product_name);
    else total += each * item.quantity;
  }

  return { ounces: missing.length ? 0 : Math.round(total * 100) / 100, missing };
}

/**
 * Look for an order an earlier attempt already created.
 *
 * `external_shipment_id` alone is not proof: the merchant's other sales channels share the account.
 * The line ids are ours, so they are what confirms it.
 *
 * @param credential - The store's ShipStation credential.
 * @param order - The order being pushed.
 * @param network - Injected network primitives.
 * @returns The existing shipment, null when there is none, or a failure when ShipStation did not say.
 */
async function findExistingShipment(
  credential: ShipStationCredential,
  order: Pick<OrderRowForPush, 'order_number'>,
  network: OrderPushNetworkOptions
): Promise<OrderPushResult | null> {
  const response = await shipStationFetch<{
    shipments?: Array<{
      shipment_id?: string;
      shipment_status?: string;
      items?: Array<{ external_order_item_id?: string | null }>;
    }>;
  }>(
    `/v2/shipments?page_size=25&external_shipment_id=${encodeURIComponent(order.order_number)}`,
    { credential, operation: `look up order ${order.order_number}`, ...network }
  );

  if (!response.ok) {
    return { ok: false, error: response.error, retryable: response.retryable };
  }

  const match = response.data.shipments?.find(
    (shipment) =>
      shipment.shipment_status !== 'cancelled' &&
      shipment.items?.some((item) =>
        item.external_order_item_id?.startsWith(`${order.order_number}-`)
      )
  );

  return match?.shipment_id ? { ok: true, shipmentId: match.shipment_id } : null;
}

/**
 * Create the shipment and its sales order. One attempt; see the file header for why.
 *
 * @param credential - The store's ShipStation credential.
 * @param orderNumber - For the log label.
 * @param payload - Request body.
 * @param network - Injected network primitives.
 * @returns The outcome.
 */
async function createShipment(
  credential: ShipStationCredential,
  orderNumber: string,
  payload: unknown,
  network: OrderPushNetworkOptions
): Promise<OrderPushResult> {
  const response = await shipStationFetch<{
    has_errors?: boolean;
    shipments?: Array<{ shipment_id?: string; errors?: string[] }>;
  }>('/v2/shipments', {
    credential,
    method: 'POST',
    body: payload,
    operation: `create shipment ${orderNumber}`,
    ...network,
    maxAttempts: 1
  });

  if (!response.ok) {
    return { ok: false, error: response.error, retryable: response.retryable };
  }

  const shipment = response.data.shipments?.[0];
  const bodyErrors = shipment?.errors ?? [];

  if (response.data.has_errors || bodyErrors.length > 0) {
    return {
      ok: false,
      error: `ShipStation rejected the shipment: ${bodyErrors.join(', ') || 'unspecified error'}`,
      // A body-level rejection is about the payload, not the weather. Retrying will not help.
      retryable: false
    };
  }

  if (!shipment?.shipment_id) {
    return {
      ok: false,
      error: 'ShipStation accepted the request but returned no shipment id',
      retryable: false
    };
  }

  return { ok: true, shipmentId: shipment.shipment_id };
}

/**
 * Execute a `shipstation_order_push` job.
 *
 * @param payload - Job payload.
 * @param network - Injected network primitives, for tests.
 * @returns True when the order is pushed (or permanently un-pushable and marked as such); false to
 *   hand the job back to the queue for retry.
 */
export async function processOrderPushJob(
  payload: OrderPushJobPayload,
  network: OrderPushNetworkOptions = {}
): Promise<boolean> {
  const { order_id: orderId, store_id: storeId } = payload;

  if (!orderId || !storeId) {
    console.error('shipstation_order_push job missing order_id/store_id');
    return false;
  }

  // One push per order at a time: the queue and the merchant's "Send" button can overlap, and two
  // simultaneous look-ups would both find nothing. The outcome is recorded before the lock goes, so the
  // next push sees the shipment id even while ShipStation is not listing the shipment yet, and a
  // cancellation cannot slip in between and tell the merchant that ShipStation never had the order.
  return db.transaction(async (client) => {
    const lock = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtextextended('order_push:' || $1::text, 0)) AS locked`,
      [orderId]
    );
    if (!lock.rows[0]?.locked) return true;
    return recordPush(orderId, storeId, await pushOrderToShipStation(orderId, storeId, network));
  });
}

/**
 * Write how a push went onto the order.
 *
 * @param orderId - Order UUID.
 * @param storeId - Owning store.
 * @param result - What happened.
 * @returns True when there is nothing left to try; false to have the queue retry.
 */
async function recordPush(orderId: string, storeId: string, result: OrderPushResult): Promise<boolean> {
  if (result.ok) {
    await setFulfillmentSyncStatus(orderId, storeId, 'pushed', {
      shipmentId: result.shipmentId ?? null,
      error: result.warning ?? null,
      incrementAttempts: true
    });
    return true;
  }

  if (result.held) {
    await setFulfillmentSyncStatus(orderId, storeId, 'on_hold', { error: null });
    return true;
  }

  if (result.neverSent) {
    await setFulfillmentSyncStatus(orderId, storeId, 'not_applicable', { error: NEVER_SENT });
    return true;
  }

  await setFulfillmentSyncStatus(orderId, storeId, 'failed', {
    error: result.error ?? 'Unknown push failure',
    incrementAttempts: true
  });

  // A permanent failure is already recorded on the order and visible to the merchant; telling the
  // queue it succeeded stops it burning retries on something that cannot improve.
  return result.retryable === false;
}
