/**
 * Locking and history shared by everything that changes a purchase order.
 *
 * Receiving posts stock against an order's lines. Editing or deleting one while that happens removed the
 * lines and their receipts and left the stock, so the same delivery could be booked twice.
 */

import type { PoolClient } from 'pg';
import { AdminApiError } from '@/lib/api/AdminApiError';

/** An order as read under lock. */
export interface LockedPurchaseOrder extends Record<string, unknown> {
  id: string;
  po_number: string;
  status: string;
  supplier_name: string;
}

/**
 * Lock an order. The first statement of any transaction that changes one.
 *
 * @param tx - An open transaction.
 * @param id - The order.
 * @param storeId - The tenant.
 * @returns The order.
 * @throws {AdminApiError} 404 when it is not this store's.
 */
export async function lockPurchaseOrder(tx: PoolClient, id: string, storeId: string): Promise<LockedPurchaseOrder> {
  const { rows } = await tx.query<LockedPurchaseOrder>(
    `SELECT id, po_number, status, supplier_name FROM purchase_orders WHERE id = $1 AND store_id = $2 FOR UPDATE`,
    [id, storeId]
  );
  if (!rows[0]) throw new AdminApiError('That purchase order is not in this store', 404);
  return rows[0];
}

/**
 * Refuse a change that would erase the record of goods that arrived. Call after {@link lockPurchaseOrder}.
 *
 * @param tx - The transaction holding the lock.
 * @param id - The order.
 * @param message - What to tell the merchant.
 * @returns Nothing.
 * @throws {AdminApiError} 409 when anything has been received.
 */
export async function refuseIfReceived(tx: PoolClient, id: string, message: string): Promise<void> {
  const { rows } = await tx.query(
    `SELECT 1 FROM purchase_order_items WHERE purchase_order_id = $1 AND quantity_received > 0
     UNION ALL
     SELECT 1 FROM purchase_order_receiving WHERE purchase_order_id = $1
     LIMIT 1`,
    [id]
  );
  if (rows.length > 0) throw new AdminApiError(message, 409);
}

/**
 * Refuse to call an order delivered when nothing has been received. `trg_po_status_needs_receipts` refuses it
 * too, but a database error is not shown to a merchant. Call after {@link lockPurchaseOrder}.
 *
 * @param tx - The transaction holding the lock.
 * @param order - The order as it was locked.
 * @param status - The status asked for, if any.
 * @returns Nothing.
 * @throws {AdminApiError} 409 when it says goods arrived and none did.
 */
export async function refuseEmptyDelivery(tx: PoolClient, order: LockedPurchaseOrder, status?: string): Promise<void> {
  if (status === order.status || (status !== 'delivered' && status !== 'partially_received')) return;
  const { rows } = await tx.query(
    'SELECT 1 FROM purchase_order_items WHERE purchase_order_id = $1 AND quantity_received > 0 LIMIT 1',
    [order.id]
  );
  if (rows.length === 0) {
    throw new AdminApiError(
      'Nothing has been received on this order yet. Receive the delivery, or close the order if it is not coming.',
      409
    );
  }
}

/**
 * Record who moved an order from one status to another.
 *
 * @param tx - The transaction holding the lock.
 * @param order - The order as it was locked.
 * @param status - Its new status. The same status records nothing.
 * @param userId - Who changed it.
 * @param notes - Why, if anyone said.
 * @returns Nothing.
 */
export async function recordStatusChange(
  tx: PoolClient,
  order: LockedPurchaseOrder,
  status: string,
  userId: string,
  notes: string | null = null
): Promise<void> {
  if (status === order.status) return;
  await tx.query(
    `INSERT INTO purchase_order_status_history (purchase_order_id, old_status, new_status, changed_by, notes)
     VALUES ($1, $2, $3, $4, $5)`,
    [order.id, order.status, status, userId, notes]
  );
}
