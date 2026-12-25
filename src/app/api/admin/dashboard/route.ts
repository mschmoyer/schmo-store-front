import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { requireAuth } from '@/lib/auth/session';
import { mapGrossProfitRow, periodDelta } from '@/lib/services/orders';
import { readGrossProfit, readOrderTotals, readTopProducts } from '@/lib/services/salesReports';
import { readStockAlerts, readUnshippedOrders } from '@/lib/services/storeAttention';

/** The trailing window the dashboard reports on, in days. */
const WINDOW_DAYS = 30;

/** Matches nothing. A login without a store gets an empty dashboard, not an error. */
const NO_STORE = '00000000-0000-0000-0000-000000000000';

/**
 * GET /api/admin/dashboard
 *
 * The ten-minute Monday answer. Four figures on this route were wrong before
 * this pass and each is annotated at its query below:
 *
 * 1. Revenue filtered `status = 'completed'`, discarding every shipped,
 *    processing and pending order — 61% of booked value.
 * 2. "Top products" put the status test in a `LEFT JOIN … ON` clause, where it
 *    filters nothing, so cancelled orders counted as sales.
 * 3. "Site visitors / This month" rendered the all-time figure: 164 against a
 *    true 22.
 * 4. "Low stock" hardcoded `stock_quantity <= 5`, ignoring the per-product
 *    `low_stock_threshold` the merchant configured.
 *
 * And one thing was missing entirely: profit. It is fully computable from data
 * the store already holds and is now the second tile on the page.
 *
 * @param request - Next.js request; requires an authenticated admin session.
 * @returns `{ success, data: { stats, recentActivity, topProducts, lowStockProducts } }`.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const storeId = user.storeId ?? NO_STORE;

    const windowStart = new Date();
    windowStart.setDate(windowStart.getDate() - WINDOW_DAYS);
    const priorStart = new Date();
    priorStart.setDate(priorStart.getDate() - WINDOW_DAYS * 2);

    // Get dashboard statistics
    const [
      productStats,
      blogStats,
      categoryStats,
      integrationStats,
      storeInfo,
      topProducts,
      stockAlerts,
      allTimeOrders,
      windowOrders,
      visitorStats,
      profitAllTime,
      profitWindow,
      profitPrior,
      unshipped
    ] = await Promise.all([
      // Product statistics
      db.query(`
        SELECT 
          COUNT(*) as total_products,
          COUNT(CASE WHEN is_active = true THEN 1 END) as visible_products,
          COUNT(CASE WHEN is_active = false THEN 1 END) as hidden_products,
          COUNT(CASE WHEN sale_price IS NOT NULL AND sale_price < base_price THEN 1 END) as products_with_discounts
        FROM products
        WHERE store_id = $1
      `, [user.storeId]),
      
      // Blog statistics
      db.query(`
        SELECT 
          COUNT(*) as total_posts,
          COUNT(CASE WHEN status = 'published' THEN 1 END) as published_posts,
          COUNT(CASE WHEN status = 'draft' THEN 1 END) as draft_posts
        FROM blog_posts
        WHERE store_id = $1
      `, [user.storeId]),
      
      // Category statistics
      db.query(`
        SELECT 
          COUNT(*) as total_categories
        FROM categories
        WHERE store_id = $1
      `, [user.storeId]),
      
      // Integration statistics
      db.query(`
        SELECT 
          integration_type,
          is_active
        FROM store_integrations
        WHERE store_id = $1
      `, [user.storeId]),
      
      // Store information (for public/private status)
      db.query(`
        SELECT 
          store_name,
          is_public,
          created_at
        FROM stores
        WHERE id = $1
      `, [user.storeId]),
      
      /*
       * Top 10 selling products. Uses the same `<> 'cancelled'` rule as the revenue figures, so the two panels
       * on this page cannot disagree.
       */
      readTopProducts(storeId, { from: null, to: null, activeOnly: true, limit: 10 }),

      // Low stock, by the merchant's own thresholds, as the Products and Inventory pages count it.
      readStockAlerts(storeId),

      /*
       * Booked revenue.
       *
       * Was `status = 'completed'`, which showed $2,174.05 of a real $5,588.11
       * and reported "$0.00 this month" while order BCA-1010 sat shipped and
       * paid. A merchant does not think an order they shipped last Tuesday is
       * not revenue. Cancellations, and only cancellations, are excluded.
       */
      readOrderTotals(storeId, { from: null, to: null }),
      readOrderTotals(storeId, { from: windowStart, to: null }),

      // Visitor statistics (visitors table)
      db.query(`
        SELECT
          COUNT(DISTINCT ip_address) as total_unique_visitors,
          COUNT(DISTINCT CASE WHEN visited_date >= $2 THEN ip_address END) as window_unique_visitors,
          COUNT(DISTINCT CASE WHEN visited_date >= CURRENT_DATE THEN ip_address END) as daily_unique_visitors
        FROM visitors
        WHERE store_id = $1
      `, [user.storeId, windowStart]),

      // Gross profit: all time, the trailing 30 days, and the 30 before that, so every figure has something to
      // be compared to. "All time" is not a period and cannot tell you whether the month was good.
      readGrossProfit(storeId, { from: null, to: null }),
      readGrossProfit(storeId, { from: windowStart, to: null }),
      readGrossProfit(storeId, { from: priorStart, to: windowStart }),

      // What is stuck. Five orders totalling $1,946.55 had been sitting unshipped for 61 to 73 days with
      // nothing in the admin mentioning it.
      readUnshippedOrders(storeId)
    ]);
    
    // Process integration stats
    const integrations = integrationStats.rows.reduce((acc, row) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      acc[(row as any).integration_type] = (row as any).is_active;
      return acc;
    }, {} as Record<string, boolean>);
    
    // Get recent activity
    const recentActivity = await db.query(`
      SELECT 
        'blog_post' as type,
        title as title,
        created_at,
        'Created blog post' as action
      FROM blog_posts
      WHERE store_id = $1
      ORDER BY created_at DESC
      LIMIT 5
    `, [user.storeId]);
    
    const windowProfit = mapGrossProfitRow(profitWindow);
    const priorProfit = mapGrossProfitRow(profitPrior);

    const stats = {
      totalProducts: parseInt(String(productStats.rows[0]?.total_products || '0')),
      visibleProducts: parseInt(String(productStats.rows[0]?.visible_products || '0')),
      hiddenProducts: parseInt(String(productStats.rows[0]?.hidden_products || '0')),
      productsWithDiscounts: parseInt(String(productStats.rows[0]?.products_with_discounts || '0')),
      totalBlogPosts: parseInt(String(blogStats.rows[0]?.total_posts || '0')),
      publishedBlogPosts: parseInt(String(blogStats.rows[0]?.published_posts || '0')),
      draftBlogPosts: parseInt(String(blogStats.rows[0]?.draft_posts || '0')),
      totalCategories: parseInt(String(categoryStats.rows[0]?.total_categories || '0')),
      integrations: {
        shipstation: integrations.shipstation || false,
        stripe: integrations.stripe || false,
      },
      // New dashboard data
      store: {
        name: storeInfo.rows[0]?.store_name || 'Unknown Store',
        isPublic: storeInfo.rows[0]?.is_public || false,
        createdAt: storeInfo.rows[0]?.created_at
      },
      /*
       * The tile is labelled "Last 30 days", so it gets the 30-day figure.
       * `monthly_unique_visitors` was computed and then never used — line 160
       * assigned `total_unique_visitors` instead, so a tile reading "This
       * month" showed 164 against a true 22 and would have drifted further
       * every month the store stayed open.
       */
      siteVisitors: parseInt(String(visitorStats.rows[0]?.window_unique_visitors || '0')),
      siteVisitorsAllTime: parseInt(String(visitorStats.rows[0]?.total_unique_visitors || '0')),
      /*
       * Counted exactly as /admin/inventory counts it — strictly below the
       * threshold and still on the shelf — so the two tiles cannot disagree.
       * Out-of-stock is a distinct, worse state and is reported separately
       * rather than folded in and inflating the low-stock figure.
       *
       * Verified: 2 low, 1 out of stock, against a dashboard that used to say
       * 3 (from its own `stock_quantity <= 5` constant) and an Inventory page
       * that said 4 (from the join fan-out).
       */
      lowStockCount: stockAlerts.low,
      outOfStockCount: stockAlerts.out,
      revenue: {
        totalRevenue: Number(allTimeOrders.total),
        monthlyRevenue: Number(windowOrders.total),
        totalOrders: allTimeOrders.orders,
        monthlyOrders: windowOrders.orders
      },
      profit: {
        windowDays: WINDOW_DAYS,
        allTime: mapGrossProfitRow(profitAllTime),
        window: windowProfit,
        prior: priorProfit,
        delta: {
          revenue: periodDelta(windowProfit.revenue, priorProfit.revenue),
          grossProfit: periodDelta(windowProfit.grossProfit, priorProfit.grossProfit),
          /* Margin is already a percentage; a percent change of a percent is
             noise, so this is the plain point difference. */
          marginPoints: priorProfit.revenue > 0
            ? windowProfit.marginPct - priorProfit.marginPct
            : null,
          orderCount: periodDelta(windowProfit.orderCount, priorProfit.orderCount),
        },
      },
      orders: unshipped
    };
    
    return NextResponse.json({
      success: true,
      data: {
        stats,
        recentActivity: recentActivity.rows,
        topProducts: topProducts.map((row) => ({
          name: row.name,
          base_price: row.base_price,
          featured_image_url: row.featured_image_url,
          sales_count: row.sales_count,
          revenue: row.revenue,
          gross_profit: row.gross_profit
        })),
        /* The counts above cover every variant; the list shows the ten lowest. */
        lowStockProducts: stockAlerts.items.slice(0, 10).map((row) => ({
          name: row.name,
          base_price: row.base_price,
          stock_quantity: row.stock_quantity,
          low_stock_threshold: row.low_stock_threshold,
          featured_image_url: row.featured_image_url,
          options: row.options
        }))
      }
    });
    
  } catch (error) {
    console.error('Dashboard stats error:', error);
    
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({
        success: false,
        error: 'Authentication required'
      }, { status: 401 });
    }
    
    return NextResponse.json({
      success: false,
      error: 'Internal server error'
    }, { status: 500 });
  }
}