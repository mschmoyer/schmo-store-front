import { NextRequest, NextResponse } from 'next/server';

import { adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { stockToLowerInShipStation } from '@/lib/billing/manual-orders';
import { db } from '@/lib/database/connection';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import { ORDER_HELD_SQL, ORDER_IS_SENT_SQL } from '@/lib/services/orders';
import { enqueueOrderPush } from '@/lib/shipstation/orderPush';

/**
 * GET /api/admin/orders/[id]/release
 *
 * What the merchant has to do in ShipStation if this finishes the order. Asked before they confirm.
 *
 * @param request - Next.js request; requires an authenticated admin session.
 * @param context - Route params carrying the order id.
 * @returns `{ success, data: { lowerInShipStation } }`, empty when there is nothing to do.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    const { id } = await params;
    const lowerInShipStation = storeId ? await stockToLowerInShipStation(storeId, id) : [];
    return NextResponse.json({ success: true, data: { lowerInShipStation } });
  } catch (error) {
    return adminErrorResponse(error, 'admin/orders/release.read');
  }
}

/**
 * POST /api/admin/orders/[id]/release
 *
 * Let a paid order that was held back go to fulfilment. An order is held when its stock had gone, or
 * the option bought had changed, by the time the payment landed. Only a person can know that has been
 * sorted out, so nothing else clears it. The reason stays on the order; who released it is recorded.
 *
 * An order added by hand is always held. When it is collected in person, or has nothing to ship, there is
 * no fulfilment to let it go to, so this finishes it instead.
 *
 * Safe to repeat: a released order is not released, or sent, twice.
 *
 * @param request - Next.js request; requires an authenticated admin session.
 * @param context - Route params carrying the order id.
 * @returns `{ success, data: { queued } }`; `queued` is false when no ShipStation is connected, and `finished` is
 *   added when that completed the order.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { storeId, userId } = await requireAuth(request);
    const { id } = await params;

    const released = storeId
      ? await db.query<{ is_sent: boolean }>(
          `UPDATE orders o
              SET fulfillment_hold_released_at = NOW(), fulfillment_hold_released_by = $3,
                  fulfillment_sync_status = CASE WHEN ${ORDER_IS_SENT_SQL} THEN 'pending' ELSE 'not_applicable' END,
                  fulfillment_status = CASE WHEN ${ORDER_IS_SENT_SQL} THEN o.fulfillment_status ELSE 'fulfilled' END,
                  status = CASE WHEN ${ORDER_IS_SENT_SQL} THEN o.status ELSE 'completed' END,
                  updated_at = NOW()
            WHERE o.id = $1 AND o.store_id = $2 AND ${ORDER_HELD_SQL}
            RETURNING ${ORDER_IS_SENT_SQL} AS is_sent`,
          [id, storeId, userId]
        )
      : null;

    if (!storeId || !released?.rowCount) {
      return NextResponse.json(
        { success: false, error: 'This order is not being held back.' },
        { status: 409 }
      );
    }

    if (!released.rows[0].is_sent) {
      return NextResponse.json({ success: true, data: { queued: false, finished: true } });
    }
    const push = await enqueueOrderPush({ orderId: id, storeId });
    if (push.enqueued) scheduleStoreDrain(storeId);
    return NextResponse.json({ success: true, data: { queued: push.enqueued } });
  } catch (error) {
    return adminErrorResponse(error, 'admin/orders/release');
  }
}
