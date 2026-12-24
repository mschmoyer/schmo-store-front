import { db } from '@/lib/database/connection';
import { v4 as uuidv4 } from 'uuid';
import {
  UUID,
  InventoryAdjustment
} from '@/lib/types/database';
import { OrderItemRow, OrderRow } from '@/lib/types/db-rows';
import { postMovement, recountTo, type InventoryReason } from '@/lib/inventory/ledger';
import { findStockVariant, type StockVariant } from '@/lib/inventory/variantRows';

/** How this service's older reason words read in the ledger. */
const LEDGER_REASONS: Record<InventoryAdjustment['reason'], InventoryReason> = {
  sale: 'sale',
  shipment: 'sale',
  return: 'return_to_stock',
  damage: 'damage',
  theft: 'shrinkage',
  found: 'correction',
  adjustment: 'correction'
};

/** A variant at or below its low-stock level. */
export interface LowStockVariant {
  [column: string]: unknown;
  id: string;
  variant_id: string;
  sku: string | null;
  name: string;
  variant_title: string | null;
  stock_quantity: number;
  low_stock_threshold: number | null;
}

/** Aggregate inventory figures for a store. */
type InventorySummaryRow = {
  total_products: string;
  in_stock_products: string;
  low_stock_products: string;
  out_of_stock_products: string;
  total_inventory_value: string;
  last_updated: Date | null;
};

/**
 * Inventory Management Service
 * 
 * Handles inventory tracking and management for ShipStation integration:
 * - Marks orders shipped (the stock left when the order line was written)
 * - Syncs with existing inventory system
 * - Handles stock level adjustments
 * - Manages low stock alerts
 * - Provides inventory reconciliation
 * 
 * @example
 * ```typescript
 * const inventoryService = new InventoryService();
 * await inventoryService.updateInventoryAfterShipment(orderId);
 * ```
 */
export class InventoryService {
  private readonly LOW_STOCK_THRESHOLD = 5;
  private readonly CRITICAL_STOCK_THRESHOLD = 1;

  /**
   * Record that an order shipped.
   *
   * No stock moves here. The order trigger posted the sale to the ledger, against the variant sold,
   * when the line was written; decrementing again on shipment counted every order twice.
   *
   * @param orderId - Order UUID
   * @returns Promise<boolean> - False when the order is missing or has no lines
   */
  async updateInventoryAfterShipment(orderId: UUID): Promise<boolean> {
    const startTime = Date.now();

    try {
      const order = await this.getOrderDetails(orderId);
      if (!order) {
        throw new Error(`Order not found: ${orderId}`);
      }

      const orderItems = await this.getOrderItems(orderId);
      if (orderItems.length === 0) {
        throw new Error(`No items found for order: ${orderId}`);
      }

      await this.updateOrderFulfillmentStatus(orderId, order.store_id, 'shipped');

      for (const item of orderItems) {
        await this.checkLowStockAlert(item.product_id, order.store_id);
      }

      await this.logInventoryOperation(
        order.store_id,
        'inventory_sync',
        'success',
        { order_id: orderId, items_processed: orderItems.length },
        { fulfillment_status: 'shipped' },
        Date.now() - startTime
      );
      return true;
    } catch (error) {
      console.error('Error updating inventory after shipment:', error);

      await this.logInventoryOperation(
        'unknown',
        'inventory_sync',
        'failure',
        { order_id: orderId },
        null,
        Date.now() - startTime,
        error instanceof Error ? error.message : 'Unknown error'
      );
      return false;
    }
  }

  /**
   * Post one adjustment to the stock ledger.
   *
   * @param adjustment - Inventory adjustment data
   * @returns Promise<void>
   * @throws When the product is not the store's, or it has several variants and none is identified
   */
  async processInventoryAdjustment(adjustment: InventoryAdjustment): Promise<void> {
    if (adjustment.quantity_change === 0) return;

    const variant = await this.resolveVariant(
      adjustment.store_id,
      adjustment.product_id,
      adjustment.variant_id,
      adjustment.sku
    );
    if (!variant.track_inventory) {
      console.log(`Inventory tracking disabled for ${variant.sku}, skipping adjustment`);
      return;
    }

    await postMovement({
      storeId: adjustment.store_id,
      productId: adjustment.product_id,
      variantId: variant.variant_id,
      delta: adjustment.quantity_change,
      reason: LEDGER_REASONS[adjustment.reason] ?? 'correction',
      referenceType: adjustment.reference_type ?? null,
      referenceId: adjustment.reference_id ?? null,
      note: adjustment.notes ?? null
    });
  }

  /**
   * Find which variant an adjustment is about, and whether its stock is tracked.
   *
   * @param storeId - Store UUID
   * @param productId - Product UUID
   * @param variantId - The variant, when the caller knows it
   * @param sku - Otherwise the SKU that identifies it among the product's variants
   * @returns The variant
   */
  private async resolveVariant(
    storeId: UUID,
    productId: UUID,
    variantId?: UUID,
    sku?: string
  ): Promise<StockVariant & { track_inventory: boolean }> {
    let named = variantId;
    if (!named && sku) {
      const bySku = await db.query<{ id: string }>(
        `SELECT id FROM product_variants WHERE store_id = $1 AND product_id = $2 AND lower(sku) = lower($3)`,
        [storeId, productId, sku]
      );
      named = bySku.rows[0]?.id;
    }
    const variant = await findStockVariant(storeId, productId, named);
    const tracked = await db.query<{ track_inventory: boolean }>(
      'SELECT track_inventory FROM product_variants WHERE id = $1 AND store_id = $2',
      [variant.variant_id, storeId]
    );
    return { ...variant, track_inventory: tracked.rows[0]?.track_inventory ?? true };
  }

  /**
   * State a variant's total on hand, posting the difference as a sync correction.
   *
   * @param storeId - Store UUID
   * @param productId - Product UUID
   * @param variantId - Variant UUID
   * @param total - Units on hand across every location
   * @param note - Why
   * @returns Whether anything moved
   */
  private async setOnHand(
    storeId: UUID,
    productId: UUID,
    variantId: UUID,
    total: number,
    note: string
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      /* The count is posted at the default location, so it is that location's share of the total. */
      await tx.query('SELECT 1 FROM products WHERE id = $1 AND store_id = $2 FOR UPDATE', [
        productId,
        storeId
      ]);
      const elsewhere = await tx.query<{ units: number }>(
        `SELECT COALESCE(SUM(l.on_hand), 0)::int AS units
           FROM inventory_levels l
           JOIN inventory_locations loc ON loc.id = l.location_id AND loc.store_id = l.store_id
          WHERE l.store_id = $1 AND l.variant_id = $2 AND NOT loc.is_default`,
        [storeId, variantId]
      );
      const entry = await recountTo(
        { storeId, productId, variantId, reason: 'sync_correction', note },
        total - (elsewhere.rows[0]?.units ?? 0),
        tx
      );
      return entry !== null;
    });
  }

  /**
   * Sync inventory with existing system
   * @param storeId - Store UUID
   * @param inventoryData - Inventory data from external system
   * @returns Promise<{ success: boolean; synced: number; errors: string[] }>
   */
  async syncInventoryWithExternalSystem(
    storeId: UUID,
    inventoryData: Array<{
      sku: string;
      available_quantity: number;
      allocated_quantity?: number;
      warehouse_id?: string;
      last_updated?: Date;
    }>
  ): Promise<{ success: boolean; synced: number; errors: string[] }> {
    const startTime = Date.now();
    const errors: string[] = [];
    let syncedCount = 0;

    for (const item of inventoryData) {
      try {
        /* A SKU names one variant per store. */
        const found = await db.query<{
          id: string;
          product_id: string;
          track_inventory: boolean;
        }>(
          `SELECT id, product_id, track_inventory FROM product_variants
            WHERE store_id = $1 AND lower(sku) = lower($2)`,
          [storeId, item.sku]
        );
        const variant = found.rows[0];
        if (!variant) {
          errors.push(`Product not found for SKU: ${item.sku}`);
          continue;
        }
        if (!variant.track_inventory) continue;

        const moved = await this.setOnHand(
          storeId,
          variant.product_id,
          variant.id,
          item.available_quantity,
          'External system sync'
        );
        if (moved) syncedCount++;

        if (item.warehouse_id) {
          await this.updateWarehouseInventory(
            storeId,
            item.sku,
            item.warehouse_id,
            item.available_quantity,
            item.allocated_quantity || 0
          );
        }
      } catch (itemError) {
        const errorMsg = `Error syncing ${item.sku}: ${itemError instanceof Error ? itemError.message : 'Unknown error'}`;
        errors.push(errorMsg);
        console.error(errorMsg);
      }
    }

    await this.logInventoryOperation(
      storeId,
      'inventory_sync',
      errors.length === 0 ? 'success' : 'warning',
      { items_requested: inventoryData.length },
      { items_synced: syncedCount, errors_count: errors.length },
      Date.now() - startTime,
      errors.length > 0 ? `${errors.length} errors occurred` : undefined
    );

    return { success: errors.length === 0, synced: syncedCount, errors };
  }

  /**
   * Handle stock level adjustments
   * @param storeId - Store UUID
   * @param adjustments - Array of inventory adjustments
   * @returns Promise<{ success: boolean; processed: number; errors: string[] }>
   */
  async handleStockLevelAdjustments(
    /* The tenant, required. This method took none at all and mutated stock addressed by bare
     * product id — a bulk cross-tenant write with nothing standing in its way but the absence of a
     * caller. */
    storeId: UUID,
    adjustments: Array<{
      product_id: UUID;
      variant_id?: UUID;
      sku: string;
      adjustment_type: 'increase' | 'decrease' | 'set';
      quantity: number;
      reason: InventoryAdjustment['reason'];
      notes?: string;
    }>
  ): Promise<{ success: boolean; processed: number; errors: string[] }> {
    const errors: string[] = [];
    let processedCount = 0;

    for (const adj of adjustments) {
      try {
        const notes = adj.notes || `Manual adjustment: ${adj.adjustment_type} ${adj.quantity}`;
        if (adj.adjustment_type === 'set') {
          const variant = await this.resolveVariant(storeId, adj.product_id, adj.variant_id, adj.sku);
          await this.setOnHand(storeId, adj.product_id, variant.variant_id, adj.quantity, notes);
        } else {
          await this.processInventoryAdjustment({
            store_id: storeId,
            product_id: adj.product_id,
            variant_id: adj.variant_id,
            sku: adj.sku,
            quantity_change: adj.adjustment_type === 'increase' ? adj.quantity : -adj.quantity,
            reason: adj.reason,
            reference_type: 'manual',
            notes
          });
        }
        processedCount++;
      } catch (itemError) {
        const errorMsg = `Error adjusting ${adj.sku}: ${itemError instanceof Error ? itemError.message : 'Unknown error'}`;
        errors.push(errorMsg);
        console.error(errorMsg);
      }
    }

    return { success: errors.length === 0, processed: processedCount, errors };
  }

  /**
   * Check for low stock alerts
   * @param productId - Product UUID
   * @param storeId - Store UUID
   * @returns Promise<void>
   */
  private async checkLowStockAlert(productId: UUID, storeId: UUID): Promise<void> {
    try {
      const low = await db.query<{
        sku: string | null;
        product_name: string;
        on_hand: number;
        low_stock_threshold: number | null;
      }>(
        `SELECT sku, product_name, on_hand, low_stock_threshold
           FROM variant_stock
          WHERE product_id = $1 AND store_id = $2 AND track_inventory
            AND on_hand <= COALESCE(low_stock_threshold, $3)`,
        [productId, storeId, this.LOW_STOCK_THRESHOLD]
      );

      for (const variant of low.rows) {
        const alertLevel = variant.on_hand <= this.CRITICAL_STOCK_THRESHOLD ? 'critical' : 'warning';
        console.warn(
          `${alertLevel.toUpperCase()} STOCK ALERT: ${variant.sku} (${variant.product_name}) - Quantity: ${variant.on_hand}, Threshold: ${variant.low_stock_threshold ?? this.LOW_STOCK_THRESHOLD}`
        );
        // TODO: Implement alert notification system
      }
    } catch (error) {
      console.error('Error checking low stock alert:', error);
    }
  }

  /**
   * Update warehouse inventory
   * @param storeId - Store UUID
   * @param sku - Product SKU
   * @param warehouseId - Warehouse ID
   * @param available - Available quantity
   * @param allocated - Allocated quantity
   * @returns Promise<void>
   */
  private async updateWarehouseInventory(
    storeId: UUID,
    sku: string,
    warehouseId: string,
    available: number,
    allocated: number
  ): Promise<void> {
    try {
      await db.query(`
        INSERT INTO inventory (
          id, store_id, sku, available, on_hand, allocated, warehouse_id, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (store_id, sku, warehouse_id) 
        DO UPDATE SET 
          available = EXCLUDED.available,
          allocated = EXCLUDED.allocated,
          on_hand = EXCLUDED.available + EXCLUDED.allocated,
          updated_at = EXCLUDED.updated_at
      `, [
        uuidv4(),
        storeId,
        sku,
        available,
        available + allocated,
        allocated,
        warehouseId,
        new Date(),
        new Date()
      ]);

    } catch (error) {
      console.error('Error updating warehouse inventory:', error);
      throw error;
    }
  }

  /**
   * Update order fulfillment status
   * @param orderId - Order UUID
   * @param storeId - Store UUID
   * @param status - Fulfillment status
   * @returns Promise<void>
   */
  private async updateOrderFulfillmentStatus(
    orderId: UUID,
    storeId: UUID,
    status: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled'
  ): Promise<void> {
    try {
      await db.query(`
        UPDATE orders 
        SET 
          fulfillment_status = $1,
          updated_at = $2
        WHERE id = $3 AND store_id = $4
      `, [status, new Date(), orderId, storeId]);

    } catch (error) {
      console.error('Error updating order fulfillment status:', error);
      throw error;
    }
  }

  /**
   * Get order details
   * @param orderId - Order UUID
   * @returns Promise<OrderRow | null>
   */
  private async getOrderDetails(orderId: UUID): Promise<OrderRow | null> {
    try {
      const result = await db.query<OrderRow>(`
        SELECT * FROM orders WHERE id = $1
      `, [orderId]);

      return result.rows[0] ?? null;
    } catch (error) {
      console.error('Error getting order details:', error);
      return null;
    }
  }

  /**
   * Get order items
   * @param orderId - Order UUID
   * @returns Promise<OrderItemRow[]>
   */
  private async getOrderItems(orderId: UUID): Promise<OrderItemRow[]> {
    try {
      const result = await db.query<OrderItemRow>(`
        SELECT * FROM order_items WHERE order_id = $1
      `, [orderId]);

      return result.rows;
    } catch (error) {
      console.error('Error getting order items:', error);
      return [];
    }
  }

  /**
   * Log inventory operation
   * @param storeId - Store UUID
   * @param operation - Operation type
   * @param status - Status
   * @param requestData - Request data
   * @param responseData - Response data
   * @param executionTimeMs - Execution time in milliseconds
   * @param errorMessage - Error message
   * @returns Promise<void>
   */
  private async logInventoryOperation(
    storeId: string,
    operation: 'inventory_sync' | 'stock_adjustment' | 'low_stock_alert',
    status: 'success' | 'failure' | 'warning',
    requestData?: Record<string, unknown>,
    responseData?: Record<string, unknown> | null,
    executionTimeMs?: number,
    errorMessage?: string
  ): Promise<void> {
    try {
      await db.query(`
        INSERT INTO integration_logs (
          id, store_id, integration_type, operation, status, 
          request_data, response_data, execution_time_ms, error_message, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `, [
        uuidv4(),
        storeId,
        'shipstation',
        operation,
        status,
        requestData ? JSON.stringify(requestData) : null,
        responseData ? JSON.stringify(responseData) : null,
        executionTimeMs,
        errorMessage,
        new Date()
      ]);
    } catch (error) {
      console.error('Error logging inventory operation:', error);
    }
  }

  /**
   * Get inventory summary for store. Counts are of variants, the things actually stocked.
   * @param storeId - Store UUID
   * @returns Promise<InventorySummary>
   */
  async getInventorySummary(storeId: UUID): Promise<{
    total_products: number;
    in_stock_products: number;
    low_stock_products: number;
    out_of_stock_products: number;
    total_inventory_value: number;
    last_updated: Date;
  }> {
    try {
      const result = await db.query<InventorySummaryRow>(`
        SELECT
          COUNT(*) as total_products,
          COUNT(CASE WHEN on_hand > 0 THEN 1 END) as in_stock_products,
          COUNT(CASE WHEN on_hand <= COALESCE(low_stock_threshold, $2) AND on_hand > 0 THEN 1 END) as low_stock_products,
          COUNT(CASE WHEN on_hand = 0 THEN 1 END) as out_of_stock_products,
          COALESCE(SUM(on_hand * price), 0) as total_inventory_value,
          (SELECT MAX(updated_at) FROM inventory_levels WHERE store_id = $1) as last_updated
        FROM variant_stock
        WHERE store_id = $1 AND track_inventory
      `, [storeId, this.LOW_STOCK_THRESHOLD]);

      const summary = result.rows[0];
      return {
        total_products: parseInt(summary.total_products, 10),
        in_stock_products: parseInt(summary.in_stock_products, 10),
        low_stock_products: parseInt(summary.low_stock_products, 10),
        out_of_stock_products: parseInt(summary.out_of_stock_products, 10),
        total_inventory_value: parseFloat(summary.total_inventory_value) || 0,
        last_updated: summary.last_updated ?? new Date(0)
      };
    } catch (error) {
      console.error('Error getting inventory summary:', error);
      throw error;
    }
  }

  /**
   * Get low stock variants
   * @param storeId - Store UUID
   * @param limit - Maximum number of variants to return
   * @returns Promise<LowStockVariant[]>
   */
  async getLowStockProducts(storeId: UUID, limit: number = 50): Promise<LowStockVariant[]> {
    try {
      const result = await db.query<LowStockVariant>(`
        SELECT product_id AS id, variant_id, sku, product_name AS name,
               NULLIF(title, 'Default Title') AS variant_title,
               on_hand AS stock_quantity, low_stock_threshold
          FROM variant_stock
         WHERE store_id = $1
           AND track_inventory
           AND on_hand <= COALESCE(low_stock_threshold, $2)
         ORDER BY on_hand ASC, product_name, position
         LIMIT $3
      `, [storeId, this.LOW_STOCK_THRESHOLD, limit]);

      return result.rows;
    } catch (error) {
      console.error('Error getting low stock products:', error);
      return [];
    }
  }
}

// Export singleton instance
export const inventoryService = new InventoryService();