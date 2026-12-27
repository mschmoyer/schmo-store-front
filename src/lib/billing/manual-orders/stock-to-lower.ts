/** What ShipStation goes on counting once an order it is never told about is finished. */

import { db } from '@/lib/database/connection';
import { ORDER_IS_SENT_SQL } from '@/lib/services/orders';
import type { StockToLower } from './labels';

/**
 * List the items whose count only the merchant can lower, in ShipStation itself.
 *
 * While the order is open the inventory sync sets these units aside. Once it is finished there is no telling
 * whether the merchant has lowered the count yet, so the sync goes back to believing ShipStation.
 *
 * @param storeId - The tenant.
 * @param orderId - The order.
 * @returns Its stock-counted items, while it is open. Empty when ShipStation is not connected, or will be sent it.
 */
export async function stockToLowerInShipStation(storeId: string, orderId: string): Promise<StockToLower[]> {
  const { rows } = await db.query<StockToLower & Record<string, unknown>>(
    `SELECT oi.product_sku AS sku, oi.quantity,
            oi.product_name || COALESCE(' (' || oi.variant_title || ')', '') AS name
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id AND oi.store_id = o.store_id
      WHERE o.id = $1 AND o.store_id = $2 AND o.source = 'manual' AND o.status IN ('pending', 'processing')
        AND NOT ${ORDER_IS_SENT_SQL}
        AND EXISTS (SELECT 1 FROM inventory_transactions t
                     WHERE t.reference_type = 'order_item' AND t.reference_id = oi.id AND t.reason = 'sale'
                       AND t.store_id = oi.store_id)
        AND EXISTS (SELECT 1 FROM store_integrations si
                     WHERE si.store_id = o.store_id AND si.integration_type = 'shipstation'
                       AND si.is_active AND si.has_credentials)
      ORDER BY oi.product_name, oi.product_sku`,
    [orderId, storeId]
  );
  return rows;
}
