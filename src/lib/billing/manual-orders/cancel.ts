/**
 * Cancelling an order a merchant added by hand, from the admin only.
 *
 * An order paid through Stripe is not cancelled here. Its money has to go back first, and refunding it in
 * full cancels it.
 */

import type { PoolClient } from 'pg';
import { db } from '@/lib/database/connection';
import { lineLabel, lockProducts } from '../reservations';
import { shipStationHasIt, type ShipStationHasIt } from './labels';
import { ManualOrderError } from './types';

/** What cancelling did, and what is left for the merchant to do. */
export interface CancelledManualOrder {
  readonly orderNumber: string;
  /** True when it was cancelled before this, so nothing changed. */
  readonly alreadyCancelled: boolean;
  /** Whether the merchant has to cancel it there too, or look. */
  readonly inShipStation: ShipStationHasIt;
  /** Items whose stock was left alone, and why. */
  readonly stockNotes: readonly string[];
}

interface OrderRow extends Record<string, unknown> {
  order_number: string;
  source: string;
  status: string;
  has_left: boolean;
  shipstation_shipment_id: string | null;
  fulfillment_sync_attempts: number | null;
}

/** One line, with the sale its writing posted. The sale is absent for an item whose stock is not counted. */
interface SoldLine extends Record<string, unknown> {
  id: string;
  name: string;
  variant_title: string | null;
  product_id: string | null;
  variant_id: string | null;
  location_id: string | null;
  units: number | null;
  exists: boolean;
  /** Whether a sync has set this item's stock since the sale. */
  recounted: boolean;
  /** Whether ShipStation has the order. */
  sent: boolean;
}

/**
 * Put back what the order took.
 *
 * A sync since the sale has already counted these units, because they never left the shelf, and set them aside
 * for the order instead (see `syncInventoryPage`). Adding them again would count them twice, so they are only
 * freed. Once ShipStation has the order it is the one setting them aside, until the merchant cancels it there.
 *
 * The older `inventory` table is left alone: nothing reads it, and the next sync overwrites it.
 *
 * @param client - The transaction holding the order.
 * @param storeId - The tenant.
 * @param orderId - The order.
 * @param userId - Who cancelled it, for the stock history.
 * @returns A sentence for each item that was left alone.
 */
async function returnStock(client: PoolClient, storeId: string, orderId: string, userId: string): Promise<string[]> {
  const sold = await client.query<{ productId: string }>(
    `SELECT DISTINCT product_id AS "productId" FROM order_items
      WHERE order_id = $1 AND store_id = $2 AND product_id IS NOT NULL`,
    [orderId, storeId]
  );
  await lockProducts(client, storeId, sold.rows);

  const { rows } = await client.query<SoldLine>(
    `SELECT oi.id, oi.product_name AS name, oi.variant_title,
            t.product_id, t.variant_id, t.location_id, -t.delta AS units,
            EXISTS (SELECT 1 FROM product_variants v
                     WHERE v.id = t.variant_id AND v.product_id = t.product_id AND v.store_id = t.store_id) AS exists,
            EXISTS (SELECT 1 FROM inventory_transactions later
                     WHERE later.store_id = t.store_id AND later.variant_id = t.variant_id
                       AND later.reason = 'sync_correction' AND later.sequence > t.sequence) AS recounted,
            o.shipstation_shipment_id IS NOT NULL AS sent
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.store_id = oi.store_id
       LEFT JOIN inventory_transactions t
              ON t.reference_type = 'order_item' AND t.reference_id = oi.id AND t.reason = 'sale'
             AND t.store_id = oi.store_id
      WHERE oi.order_id = $1 AND oi.store_id = $2
      ORDER BY t.product_id, t.variant_id, oi.id`,
    [orderId, storeId]
  );

  const notes: string[] = [];
  for (const line of rows) {
    const label = lineLabel({ name: line.name, variantTitle: line.variant_title });
    if (line.units === null) continue;
    if (!line.exists) {
      notes.push(`${label} has been deleted, so its stock could not be put back.`);
    } else if (line.recounted && line.sent) {
      notes.push(`${label}: a ShipStation sync has already set its stock since, so it was left alone.`);
    } else if (line.recounted) {
      await client.query(
        `UPDATE inventory_levels SET committed = GREATEST(committed - $3, 0), updated_at = NOW()
          WHERE store_id = $1 AND variant_id = $2 AND committed > 0`,
        [storeId, line.variant_id, line.units]
      );
    } else {
      await client.query(
        `SELECT post_inventory_movement($1, $2, $3, 'return_to_stock'::inventory_reason, $4, 'order_item', $5, $6, $7, NULL, $8)`,
        [storeId, line.product_id, line.units, line.location_id, line.id, userId, 'Order cancelled', line.variant_id]
      );
    }
  }
  return notes;
}

/**
 * Cancel an order added by hand that has not gone out. Safe to repeat: its stock goes back once.
 *
 * @param by - The merchant, from their session.
 * @param orderId - The order.
 * @returns What happened.
 * @throws {ManualOrderError} When it is not in this store, was paid through Stripe, or has gone out.
 */
export async function cancelManualOrder(
  by: { readonly storeId: string; readonly userId: string },
  orderId: string
): Promise<CancelledManualOrder> {
  return db.transaction(async (client) => {
    const { rows } = await client.query<OrderRow>(
      `SELECT order_number, source, status, shipstation_shipment_id,
              fulfillment_sync_attempts, (shipped_at IS NOT NULL OR tracking_number IS NOT NULL) AS has_left
         FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [orderId, by.storeId]
    );
    const order = rows[0];
    if (!order) throw new ManualOrderError('Order not found', 'not_found');
    if (order.source !== 'manual') {
      throw new ManualOrderError(
        'This order was paid through Stripe. Refund it in full in Stripe, and it is cancelled here.',
        'conflict'
      );
    }

    const done = { orderNumber: order.order_number, inShipStation: shipStationHasIt(order) };
    if (order.status === 'cancelled') return { ...done, alreadyCancelled: true, stockNotes: [] };
    if (order.has_left || !['pending', 'processing'].includes(order.status)) {
      throw new ManualOrderError(
        order.has_left
          ? 'This order has shipped, so it cannot be cancelled.'
          : `This order is ${order.status}, so it cannot be cancelled.`,
        'conflict'
      );
    }

    // The push holds this while it talks to ShipStation. Cancelling meanwhile would leave the parcel there
    // with nobody told.
    const push = await client.query<{ free: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtextextended('order_push:' || $1::text, 0)) AS free`,
      [orderId]
    );
    if (!push.rows[0].free) {
      throw new ManualOrderError('This order is being sent to ShipStation right now. Try again in a minute.', 'conflict');
    }

    const stockNotes = await returnStock(client, by.storeId, orderId, by.userId);
    await client.query(
      `UPDATE orders
          SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $3,
              fulfillment_sync_status = CASE WHEN shipstation_shipment_id IS NULL AND fulfillment_sync_status <> 'failed'
                                             THEN 'not_applicable' ELSE fulfillment_sync_status END
        WHERE id = $1 AND store_id = $2`,
      [orderId, by.storeId, by.userId]
    );
    await client.query(
      `DELETE FROM job_queue
        WHERE store_id = $1 AND job_type = 'shipstation_order_push' AND payload->>'order_id' = $2::text
          AND status IN ('pending', 'retrying')`,
      [by.storeId, orderId]
    );
    return { ...done, alreadyCancelled: false, stockNotes };
  });
}
