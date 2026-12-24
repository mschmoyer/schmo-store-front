import { db } from '@/lib/database/connection';
import { salesLineMatch } from '@/lib/inventory/variantRows';

export class InventorySnapshotService {
  /**
   * Create a daily snapshot for a store
   */
  async createDailySnapshot(storeId: string, snapshotDate: Date = new Date()): Promise<{ success: boolean; snapshotId?: string; error?: string }> {
    try {
      // Call the database function to create snapshot
      const result = await db.query<{ snapshot_id: string | null }>(
        'SELECT create_inventory_snapshot($1, $2::date) as snapshot_id',
        [storeId, snapshotDate]
      );

      const snapshotId = result.rows[0]?.snapshot_id;

      if (!snapshotId) {
        return { success: false, error: 'Failed to create snapshot' };
      }

      // Calculate additional metrics not handled by the function
      await this.updateTurnoverMetrics(snapshotId, storeId, snapshotDate);
      await this.updateSupplierBreakdown(snapshotId, storeId);
      await this.updateWarehouseBreakdown(snapshotId, storeId);

      return { success: true, snapshotId };
    } catch (error) {
      console.error('Error creating inventory snapshot:', error);
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  }

  /**
   * Update turnover metrics for a snapshot
   */
  private async updateTurnoverMetrics(snapshotId: string, storeId: string, snapshotDate: Date): Promise<void> {
    try {
      // Calculate average turnover ratio and days to sell, across variants
      const turnoverQuery = `
        WITH sales_data AS (
          SELECT
            vs.on_hand,
            vs.cost_price,
            COALESCE((
              SELECT SUM(oi.quantity)
                FROM order_items oi
                JOIN orders o ON o.id = oi.order_id
               WHERE o.store_id = vs.store_id
                 AND ${salesLineMatch('oi', 'vs', 'variant_id')}
                 AND o.created_at >= $2::date - INTERVAL '90 days'
                 AND o.status <> 'cancelled'
            ), 0) AS units_sold_90_days
          FROM variant_stock vs
          WHERE vs.store_id = $1
            AND vs.is_active
        ),
        turnover_metrics AS (
          SELECT
            AVG(CASE
              WHEN on_hand > 0 THEN (units_sold_90_days * 4.0) / on_hand
              ELSE 0
            END) as avg_turnover_ratio,
            AVG(CASE
              WHEN units_sold_90_days > 0 THEN (on_hand * 90.0) / units_sold_90_days
              ELSE 365
            END) as avg_days_to_sell,
            COUNT(CASE WHEN (units_sold_90_days * 4.0) / NULLIF(on_hand, 0) > 6 THEN 1 END) as fast_moving_count,
            COUNT(CASE WHEN units_sold_90_days > 0 AND units_sold_90_days < 5 AND on_hand > 0 THEN 1 END) as slow_moving_count,
            COALESCE(SUM(CASE WHEN units_sold_90_days > 0 AND units_sold_90_days < 5 THEN on_hand * cost_price ELSE 0 END), 0) as slow_moving_value
          FROM sales_data
        )
        UPDATE inventory_snapshots
        SET
          avg_turnover_ratio = tm.avg_turnover_ratio,
          avg_days_to_sell = tm.avg_days_to_sell,
          fast_moving_count = tm.fast_moving_count,
          slow_moving_count = tm.slow_moving_count,
          slow_moving_value = tm.slow_moving_value
        FROM turnover_metrics tm
        WHERE inventory_snapshots.id = $3 AND inventory_snapshots.store_id = $1
      `;

      await db.query(turnoverQuery, [storeId, snapshotDate, snapshotId]);
    } catch (error) {
      console.error('Error updating turnover metrics:', error);
    }
  }

  /**
   * Update supplier breakdown for a snapshot
   */
  private async updateSupplierBreakdown(snapshotId: string, storeId: string): Promise<void> {
    try {
      await db.query(
        `UPDATE inventory_snapshots
            SET value_by_supplier = COALESCE((
              SELECT jsonb_object_agg(supplier_name, total_value)
                FROM (
                  SELECT COALESCE(s.name, 'No supplier') AS supplier_name,
                         SUM(vs.on_hand * COALESCE(vs.cost_price, 0)) AS total_value
                    FROM variant_stock vs
                    JOIN products p ON p.id = vs.product_id AND p.store_id = vs.store_id
                    LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.store_id = p.store_id
                   WHERE vs.store_id = $1 AND vs.is_active
                   GROUP BY 1
                ) supplier_totals
            ), '{}'::jsonb)
          WHERE id = $2 AND store_id = $1`,
        [storeId, snapshotId]
      );
    } catch (error) {
      console.error('Error updating supplier breakdown:', error);
    }
  }

  /**
   * Update warehouse breakdown for a snapshot, from the ledger's balances per location
   */
  private async updateWarehouseBreakdown(snapshotId: string, storeId: string): Promise<void> {
    try {
      await db.query(
        `UPDATE inventory_snapshots
            SET value_by_warehouse = COALESCE((
              SELECT jsonb_object_agg(name, total_value)
                FROM (
                  SELECT loc.name, SUM(l.on_hand * COALESCE(vs.cost_price, 0)) AS total_value
                    FROM inventory_levels l
                    JOIN inventory_locations loc ON loc.id = l.location_id AND loc.store_id = l.store_id
                    JOIN variant_stock vs ON vs.variant_id = l.variant_id AND vs.store_id = l.store_id
                   WHERE l.store_id = $1 AND vs.is_active
                   GROUP BY loc.name
                ) warehouse_totals
            ), '{}'::jsonb)
          WHERE id = $2 AND store_id = $1`,
        [storeId, snapshotId]
      );
    } catch (error) {
      console.error('Error updating warehouse breakdown:', error);
    }
  }

  /**
   * Get snapshot history for a store
   */
  async getSnapshotHistory(
    storeId: string, 
    startDate: Date, 
    endDate: Date
  ): Promise<unknown[]> {
    try {
      const query = `
        SELECT * FROM inventory_snapshots
        WHERE store_id = $1
          AND snapshot_date >= $2
          AND snapshot_date <= $3
        ORDER BY snapshot_date DESC
      `;

      const result = await db.query(query, [storeId, startDate, endDate]);
      return result.rows;
    } catch (error) {
      console.error('Error fetching snapshot history:', error);
      return [];
    }
  }

  /**
   * Backfill historical snapshots
   */
  async backfillSnapshots(
    storeId: string, 
    startDate: Date, 
    endDate: Date = new Date()
  ): Promise<{ success: boolean; count: number; error?: string }> {
    try {
      const result = await db.query<{ count: number | null }>(
        'SELECT backfill_inventory_snapshots($1, $2::date, $3::date) as count',
        [storeId, startDate, endDate]
      );

      const count = result.rows[0]?.count || 0;

      return { success: true, count };
    } catch (error) {
      console.error('Error backfilling snapshots:', error);
      return { 
        success: false, 
        count: 0,
        error: error instanceof Error ? error.message : 'Unknown error' 
      };
    }
  }

  /**
   * Get latest snapshot for a store
   */
  async getLatestSnapshot(storeId: string): Promise<unknown | null> {
    try {
      const query = `
        SELECT * FROM inventory_snapshots
        WHERE store_id = $1
        ORDER BY snapshot_date DESC
        LIMIT 1
      `;

      const result = await db.query(query, [storeId]);
      return result.rows[0] || null;
    } catch (error) {
      console.error('Error fetching latest snapshot:', error);
      return null;
    }
  }

  /**
   * Check if snapshot exists for a date
   */
  async snapshotExists(storeId: string, date: Date): Promise<boolean> {
    try {
      const query = `
        SELECT EXISTS(
          SELECT 1 FROM inventory_snapshots
          WHERE store_id = $1 AND snapshot_date = $2::date
        ) as exists
      `;

      const result = await db.query<{ exists: boolean }>(query, [storeId, date]);
      return result.rows[0]?.exists || false;
    } catch (error) {
      console.error('Error checking snapshot existence:', error);
      return false;
    }
  }
}

export const inventorySnapshotService = new InventorySnapshotService();