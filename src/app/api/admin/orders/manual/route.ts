import { NextRequest, NextResponse } from 'next/server';

import { createManualOrder } from '@/lib/billing/manual-orders';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';

import { limitManualOrders, manualOrderAuthor, manualOrderFailure } from './_shared';

/**
 * POST /api/admin/orders/manual
 *
 * Add the order a preview priced. It starts held. Safe to repeat: one preview makes one order.
 *
 * @param request - Requires an authenticated admin session. Body: `quote_id` and nothing else that counts.
 * @returns `{ success, data: { orderId, orderNumber, alreadyExisted } }`.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const by = await manualOrderAuthor(request);
    await limitManualOrders(by.userId, 'create');
    const body = (await request.json().catch(() => null)) as { quote_id?: unknown } | null;
    const { emailQueued, ...data } = await createManualOrder(by, String(body?.quote_id ?? ''));
    if (emailQueued) scheduleStoreDrain(by.storeId);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return manualOrderFailure(error, 'orders.manual.create');
  }
}
