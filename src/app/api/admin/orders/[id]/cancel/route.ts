import { NextRequest, NextResponse } from 'next/server';

import { cancelManualOrder } from '@/lib/billing/manual-orders';

import { manualOrderAuthor, manualOrderFailure } from '../../manual/_shared';

/**
 * POST /api/admin/orders/[id]/cancel
 *
 * Cancel an order added by hand that has not gone out, and put its stock back. Safe to repeat. An order
 * paid through Stripe is refused: refunding it cancels it.
 *
 * @param request - Requires an authenticated admin session.
 * @param context - Route params carrying the order id.
 * @returns `{ success, data }` with a `CancelledManualOrder`.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const by = await manualOrderAuthor(request);
    const { id } = await params;
    return NextResponse.json({ success: true, data: await cancelManualOrder(by, id) });
  } catch (error) {
    return manualOrderFailure(error, 'orders.cancel');
  }
}
