import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { readOrder } from '@/lib/services/orderDetail';

/**
 * GET /api/admin/orders/[id]
 *
 * One order: the customer, the destination, the lines with their per-line
 * margin, the tracking number, and the coupon that was redeemed against it.
 *
 * @param request - Next.js request; requires an authenticated admin session.
 * @param context - Route params carrying the order id.
 * @returns `{ success, data: { order, items, coupon } }`.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(request);
    if (!user.storeId) {
      return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
    }

    const { id } = await params;

    const found = await readOrder(user.storeId, id);
    if (!found) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }
    const { order, items, coupon } = found;

    const knownCostLines = items.filter((line) => line.lineProfit !== null);
    const itemsRevenue = knownCostLines.reduce((sum, line) => sum + line.lineTotal, 0);
    const itemsProfit = knownCostLines.reduce((sum, line) => sum + (line.lineProfit ?? 0), 0);

    return NextResponse.json({
      success: true,
      data: {
        order,
        items,
        profit: {
          revenue: itemsRevenue,
          grossProfit: itemsProfit,
          marginPct: itemsRevenue > 0 ? (itemsProfit / itemsRevenue) * 100 : 0,
          // True when a line had no cost on file, so the figure understates.
          partial: knownCostLines.length !== items.length,
        },
        coupon,
      },
    });
  } catch (error) {
    console.error('Admin order detail GET error:', error);

    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
