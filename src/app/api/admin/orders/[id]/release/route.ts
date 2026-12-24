import { NextRequest, NextResponse } from 'next/server';

import { adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import { ORDER_HELD_SQL } from '@/lib/services/orders';
import { enqueueOrderPush } from '@/lib/shipstation/orderPush';

/**
 * POST /api/admin/orders/[id]/release
 *
 * Let a paid order that was held back go to fulfilment. An order is held when its stock had gone, or
 * the option bought had changed, by the time the payment landed. Only a person can know that has been
 * sorted out, so nothing else clears it. The reason stays on the order; who released it is recorded.
 *
 * Safe to repeat: a released order is not released, or sent, twice.
 *
 * @param request - Next.js request; requires an authenticated admin session.
 * @param context - Route params carrying the order id.
 * @returns `{ success, data: { queued } }`; `queued` is false when no ShipStation is connected.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { storeId, userId } = await requireAuth(request);
    const { id } = await params;

    const released = storeId
      ? await db.query(
          `UPDATE orders o
              SET fulfillment_hold_released_at = NOW(), fulfillment_hold_released_by = $3,
                  fulfillment_sync_status = 'pending', updated_at = NOW()
            WHERE o.id = $1 AND o.store_id = $2 AND ${ORDER_HELD_SQL}`,
          [id, storeId, userId]
        )
      : null;

    if (!storeId || !released?.rowCount) {
      return NextResponse.json(
        { success: false, error: 'This order is not being held back.' },
        { status: 409 }
      );
    }

    const push = await enqueueOrderPush({ orderId: id, storeId });
    if (push.enqueued) scheduleStoreDrain(storeId);
    return NextResponse.json({ success: true, data: { queued: push.enqueued } });
  } catch (error) {
    return adminErrorResponse(error, 'admin/orders/release');
  }
}
