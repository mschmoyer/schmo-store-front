import { NextRequest, NextResponse } from 'next/server';

import { previewManualOrder } from '@/lib/billing/manual-orders';

import { limitManualOrders, manualOrderAuthor, manualOrderFailure } from '../_shared';

/**
 * POST /api/admin/orders/manual/preview
 *
 * Price an order the merchant is adding by hand, and keep the price for 15 minutes. Sells nothing.
 *
 * @param request - Requires an authenticated admin session. Body: `manualOrderSchema`, plus `email_shopper`.
 * @returns `{ success, data }` with a `ManualOrderPreview`, or an error naming everything that is wrong.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const by = await manualOrderAuthor(request);
    await limitManualOrders(by.userId, 'preview');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const data = await previewManualOrder(by, body, body?.email_shopper === true);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return manualOrderFailure(error, 'orders.manual.preview');
  }
}
