import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { requireAuth } from '@/lib/auth/session';
import { format, startOfDay, endOfDay, subDays } from 'date-fns';
import { purchaseLineMatch, variantOptionsSql } from '@/lib/inventory/variantRows';
import { variantName, type VariantChoice } from '@/lib/inventory/variantLabel';

/** Aggregate inventory valuation figures for a store. */
type InventoryValuationRow = {
  total_products: string;
  total_quantity: string;
  total_cost_value: string;
  total_retail_value: string;
};

/** A point on the historical valuation trend, from `inventory_snapshots`. */
type ValuationSnapshotRow = {
  date: Date;
  total_cost_value: string | null;
  total_retail_value: string | null;
  total_quantity: number | null;
  product_count: number | null;
};

// These interfaces are used in the response structure
// They are typed explicitly for clarity and documentation

interface HistoricalValuePoint {
  date: string;
  total_cost_value: number;
  total_retail_value: number;
  total_quantity: number;
  product_count: number;
}

interface ValuationSummary {
  total_cost_value: number;
  total_retail_value: number;
  total_quantity: number;
  total_products: number;
  /** Spread over **retail**. See the summary construction below. */
  average_margin_percentage: number;
  /** The same spread over **cost**. A different number with a different name. */
  average_markup_percentage: number;
  total_potential_profit: number;
}

interface PeriodComparison {
  current_period: ValuationSummary;
  previous_period: ValuationSummary;
  cost_value_change: number;
  cost_value_change_percentage: number;
  retail_value_change: number;
  retail_value_change_percentage: number;
  quantity_change: number;
  quantity_change_percentage: number;
}

/**
 * GET /api/admin/inventory/reports/valuation
 * Calculate inventory valuation metrics
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!user.storeId) {
      return NextResponse.json({
        success: false,
        error: 'Store not found'
      }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const endDateParam = searchParams.get('endDate');
    const startDateParam = searchParams.get('startDate');
    const compareWithPrevious = searchParams.get('comparePrevious') === 'true';

    // Default to current date if not provided
    const endDate = endDateParam ? endOfDay(new Date(endDateParam)) : endOfDay(new Date());
    const startDate = startDateParam ? startOfDay(new Date(startDateParam)) : startOfDay(subDays(endDate, 30));

    /*
     * One row per variant, priced at that variant's own cost and price. Valuing the product's total
     * at one cost would price every size at whichever variant the product row happens to summarise.
     */
    const COST = 'COALESCE(vs.cost_price, vs.price * 0.6)';
    const STOCKED = `vs.store_id = $1 AND vs.is_active AND vs.on_hand > 0`;
    const MARGINS = `
        -- Margin divides by RETAIL. Dividing by cost is markup, and it is why
        -- this report once displayed 97.3% against a true 49.3%.
        CASE WHEN SUM(vs.on_hand * vs.price) = 0 THEN 0
             ELSE ((SUM(vs.on_hand * vs.price) - SUM(vs.on_hand * ${COST}))
                   / SUM(vs.on_hand * vs.price)) * 100
        END as margin_percentage`;
    const TOTALS = `
        COUNT(DISTINCT vs.product_id) as product_count,
        COALESCE(SUM(vs.on_hand), 0) as quantity,
        COALESCE(SUM(vs.on_hand * ${COST}), 0) as cost_value,
        COALESCE(SUM(vs.on_hand * vs.price), 0) as retail_value`;

    // Calculate current inventory value
    const currentValueResult = await db.query<InventoryValuationRow>(
      `SELECT
         COUNT(DISTINCT vs.product_id) as total_products,
         COALESCE(SUM(vs.on_hand), 0) as total_quantity,
         COALESCE(SUM(vs.on_hand * ${COST}), 0) as total_cost_value,
         COALESCE(SUM(vs.on_hand * vs.price), 0) as total_retail_value
       FROM variant_stock vs
       WHERE ${STOCKED}`,
      [user.storeId]
    );
    const currentValue = currentValueResult.rows[0];

    // Get value by category
    const categoryResult = await db.query(
      `SELECT COALESCE(c.name, 'Uncategorized') as category, ${TOTALS}, ${MARGINS}
         FROM variant_stock vs
         LEFT JOIN categories c ON c.id = vs.category_id AND c.store_id = vs.store_id
        WHERE ${STOCKED}
        GROUP BY c.name
        ORDER BY cost_value DESC`,
      [user.storeId]
    );

    /* Each variant belongs to one supplier: whoever it was last ordered from, else the product's.
     * Joining every purchase line counted a variant's stock once per order it had ever been on. */
    const supplierResult = await db.query(
      `SELECT s.id as supplier_id, s.name as supplier_name, ${TOTALS}, ${MARGINS}
         FROM variant_stock vs
         JOIN products p ON p.id = vs.product_id AND p.store_id = vs.store_id
         LEFT JOIN LATERAL (
           SELECT po.supplier_id
             FROM purchase_order_items poi
             JOIN purchase_orders po ON po.id = poi.purchase_order_id
            WHERE po.store_id = vs.store_id AND po.supplier_id IS NOT NULL
              AND ${purchaseLineMatch('poi', 'vs', 'variant_id')}
            ORDER BY po.created_at DESC, po.id
            LIMIT 1
         ) latest ON TRUE
         JOIN suppliers s ON s.id = COALESCE(latest.supplier_id, p.supplier_id)
                         AND s.store_id = vs.store_id
        WHERE ${STOCKED}
        GROUP BY s.id, s.name
        ORDER BY cost_value DESC`,
      [user.storeId]
    );

    // Get value by stock location, from the ledger's balances
    const warehouseResult = await db.query(
      `SELECT loc.id as warehouse_id, loc.name as warehouse_name,
              COUNT(DISTINCT vs.product_id) as product_count,
              COALESCE(SUM(l.on_hand), 0) as quantity,
              COALESCE(SUM(l.on_hand * ${COST}), 0) as cost_value,
              COALESCE(SUM(l.on_hand * vs.price), 0) as retail_value
         FROM inventory_levels l
         JOIN inventory_locations loc ON loc.id = l.location_id AND loc.store_id = l.store_id
         JOIN variant_stock vs ON vs.variant_id = l.variant_id AND vs.store_id = l.store_id
        WHERE l.store_id = $1 AND vs.is_active AND l.on_hand > 0
        GROUP BY loc.id, loc.name
        ORDER BY cost_value DESC`,
      [user.storeId]
    );

    // Get top 10 most valuable variants
    const topProductsResult = await db.query(
      `SELECT
         vs.product_id, vs.variant_id, vs.sku, vs.product_name as name,
         ${variantOptionsSql('vs', 'variant_id')} as options,
         COALESCE(c.name, 'Uncategorized') as category,
         vs.on_hand as quantity,
         ${COST} as cost_price,
         vs.price as retail_price,
         vs.on_hand * ${COST} as total_cost_value,
         vs.on_hand * vs.price as total_retail_value,
         CASE WHEN vs.price = 0 THEN 0 ELSE ((vs.price - ${COST}) / vs.price) * 100 END
           as margin_percentage
       FROM variant_stock vs
       LEFT JOIN categories c ON c.id = vs.category_id AND c.store_id = vs.store_id
       WHERE ${STOCKED}
       ORDER BY total_cost_value DESC, vs.product_id, vs.position
       LIMIT 10`,
      [user.storeId]
    );

    // Get historical value trend from inventory_snapshots
    const historicalQuery = `
      SELECT 
        snapshot_date::date as date,
        total_cost_value,
        total_retail_value,
        total_quantity,
        total_products as product_count
      FROM inventory_snapshots
      WHERE store_id = $1
        AND snapshot_date >= $2
        AND snapshot_date <= $3
      ORDER BY snapshot_date ASC
    `;

    const historicalResult = await db.query<ValuationSnapshotRow>(historicalQuery, [user.storeId, startDate, endDate]);

    // If no historical data, create a single point with current values
    const historicalData: HistoricalValuePoint[] = historicalResult.rows.length > 0
      ? historicalResult.rows.map(row => ({
          date: format(new Date(row.date), 'yyyy-MM-dd'),
          total_cost_value: Number(row.total_cost_value) || 0,
          total_retail_value: Number(row.total_retail_value) || 0,
          total_quantity: Number(row.total_quantity) || 0,
          product_count: Number(row.product_count) || 0
        }))
      : [{
          date: format(endDate, 'yyyy-MM-dd'),
          total_cost_value: Number(currentValue.total_cost_value) || 0,
          total_retail_value: Number(currentValue.total_retail_value) || 0,
          total_quantity: Number(currentValue.total_quantity) || 0,
          product_count: Number(currentValue.total_products) || 0
        }];

    // Calculate summary
    const summary: ValuationSummary = {
      total_cost_value: Number(currentValue.total_cost_value) || 0,
      total_retail_value: Number(currentValue.total_retail_value) || 0,
      total_quantity: Number(currentValue.total_quantity) || 0,
      total_products: Number(currentValue.total_products) || 0,
      /*
       * MARGIN vs MARKUP.
       *
       * This divided the spread by COST and called the result "margin", so the
       * report headlined AVG MARGIN 97.3% where the true gross margin is 49.3%.
       * A merchant reading 97.3% believes they keep 97 cents on the dollar;
       * they keep 49, and pricing decisions made on that number lose money.
       *
       * Both figures are now returned under their real names. Merchants use
       * both words and mean different things by them.
       *
       * Verified:
       *   SELECT SUM(stock_quantity * base_price) AS retail,
       *          SUM(stock_quantity * COALESCE(cost_price, base_price*0.6)) AS cost
       *     FROM products WHERE store_id = '650e8400-…0001'
       *      AND is_active AND stock_quantity > 0;
       *   -> retail 43958.00, cost 22275.99
       *      margin (43958.00-22275.99)/43958.00 = 49.3%
       *      markup (43958.00-22275.99)/22275.99 = 97.3%
       */
      average_margin_percentage: Number(currentValue.total_retail_value) > 0
        ? ((Number(currentValue.total_retail_value) - Number(currentValue.total_cost_value)) / Number(currentValue.total_retail_value)) * 100
        : 0,
      average_markup_percentage: Number(currentValue.total_cost_value) > 0
        ? ((Number(currentValue.total_retail_value) - Number(currentValue.total_cost_value)) / Number(currentValue.total_cost_value)) * 100
        : 0,
      /*
       * Unrealised spread on stock that has not sold. It is not profit, it is
       * not realisable, and it was presented in the same visual register as
       * money the merchant has. The name now says so; the component labels it
       * accordingly.
       */
      total_potential_profit: Number(currentValue.total_retail_value) - Number(currentValue.total_cost_value)
    };

    // Period comparison if requested
    let periodComparison: PeriodComparison | null = null;
    if (compareWithPrevious) {
      const periodLength = Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
      const previousEndDate = subDays(endDate, periodLength);

      const previousQuery = `
        SELECT 
          COALESCE(total_cost_value, 0) as total_cost_value,
          COALESCE(total_retail_value, 0) as total_retail_value,
          COALESCE(total_quantity, 0) as total_quantity,
          COALESCE(total_products, 0) as total_products
        FROM inventory_snapshots
        WHERE store_id = $1
          AND snapshot_date::date = $2::date
        ORDER BY snapshot_date DESC
        LIMIT 1
      `;

      const previousResult = await db.query<InventoryValuationRow & { total_products: string }>(previousQuery, [user.storeId, previousEndDate]);
      
      if (previousResult.rows.length > 0) {
        const previous = previousResult.rows[0];
        const previousSummary: ValuationSummary = {
          total_cost_value: Number(previous.total_cost_value) || 0,
          total_retail_value: Number(previous.total_retail_value) || 0,
          total_quantity: Number(previous.total_quantity) || 0,
          total_products: Number(previous.total_products) || 0,
          // Same denominator fix as the current period, so the two halves of
          // the comparison are the same measurement.
          average_margin_percentage: Number(previous.total_retail_value) > 0
            ? ((Number(previous.total_retail_value) - Number(previous.total_cost_value)) / Number(previous.total_retail_value)) * 100
            : 0,
          average_markup_percentage: Number(previous.total_cost_value) > 0
            ? ((Number(previous.total_retail_value) - Number(previous.total_cost_value)) / Number(previous.total_cost_value)) * 100
            : 0,
          total_potential_profit: Number(previous.total_retail_value) - Number(previous.total_cost_value)
        };

        periodComparison = {
          current_period: summary,
          previous_period: previousSummary,
          cost_value_change: summary.total_cost_value - previousSummary.total_cost_value,
          cost_value_change_percentage: previousSummary.total_cost_value > 0
            ? ((summary.total_cost_value - previousSummary.total_cost_value) / previousSummary.total_cost_value) * 100
            : 0,
          retail_value_change: summary.total_retail_value - previousSummary.total_retail_value,
          retail_value_change_percentage: previousSummary.total_retail_value > 0
            ? ((summary.total_retail_value - previousSummary.total_retail_value) / previousSummary.total_retail_value) * 100
            : 0,
          quantity_change: summary.total_quantity - previousSummary.total_quantity,
          quantity_change_percentage: previousSummary.total_quantity > 0
            ? ((summary.total_quantity - previousSummary.total_quantity) / previousSummary.total_quantity) * 100
            : 0
        };
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        summary,
        by_category: categoryResult.rows.map(row => ({
          category: row.category,
          cost_value: Number(row.cost_value) || 0,
          retail_value: Number(row.retail_value) || 0,
          quantity: Number(row.quantity) || 0,
          product_count: Number(row.product_count) || 0,
          margin_percentage: Number(row.margin_percentage) || 0
        })),
        by_supplier: supplierResult.rows.map(row => ({
          supplier_id: row.supplier_id,
          supplier_name: row.supplier_name,
          cost_value: Number(row.cost_value) || 0,
          retail_value: Number(row.retail_value) || 0,
          quantity: Number(row.quantity) || 0,
          product_count: Number(row.product_count) || 0,
          margin_percentage: Number(row.margin_percentage) || 0
        })),
        by_warehouse: warehouseResult.rows.map(row => ({
          warehouse_id: row.warehouse_id,
          warehouse_name: row.warehouse_name,
          cost_value: Number(row.cost_value) || 0,
          retail_value: Number(row.retail_value) || 0,
          quantity: Number(row.quantity) || 0,
          product_count: Number(row.product_count) || 0
        })),
        top_products: topProductsResult.rows.map(row => ({
          product_id: row.product_id,
          variant_id: row.variant_id,
          sku: row.sku,
          name: variantName(String(row.name), row.options as VariantChoice[]),
          category: row.category,
          quantity: Number(row.quantity) || 0,
          cost_price: Number(row.cost_price) || 0,
          retail_price: Number(row.retail_price) || 0,
          total_cost_value: Number(row.total_cost_value) || 0,
          total_retail_value: Number(row.total_retail_value) || 0,
          margin_percentage: Number(row.margin_percentage) || 0
        })),
        historical_trend: historicalData,
        period_comparison: periodComparison,
        period: {
          start_date: format(startDate, 'yyyy-MM-dd'),
          end_date: format(endDate, 'yyyy-MM-dd')
        }
      }
    });

  } catch (error) {
    console.error('Inventory valuation report error:', error);
    
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({
        success: false,
        error: 'Authentication required'
      }, { status: 401 });
    }
    
    return NextResponse.json({
      success: false,
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}