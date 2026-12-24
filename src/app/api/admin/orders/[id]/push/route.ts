import { NextRequest, NextResponse } from 'next/server';
import { adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { processOrderPushJob } from '@/lib/shipstation/orderPush';

/** Up to three rounds against ShipStation, each a look-up and a create. */
export const maxDuration = 120;

/** The columns that say where an order stands. */
interface PushStateRow {
  [key: string]: unknown;
  payment_status: string | null;
  hold_reason: string | null;
  fulfillment_sync_error: string | null;
  shipstation_shipment_id: string | null;
}

/**
 * POST /api/admin/orders/[id]/push
 *
 * Send one order to ShipStation now, for an order whose automatic push failed or that predates the
 * connection. Runs in the request rather than through the queue, so the merchant sees ShipStation's
 * answer instead of "queued". Safe to repeat: an order already there is found, not created again.
 *
 * @param request - Next.js request; requires an authenticated admin session.
 * @param context - Route params carrying the order id.
 * @returns `{ success, data: { warning } }`, or `{ success: false, error }` with ShipStation's reason.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    const { id } = await params;
    const readState = async (): Promise<PushStateRow | undefined> =>
      (
        await db.query<PushStateRow>(
          `SELECT payment_status, fulfillment_sync_error, shipstation_shipment_id,
                  CASE WHEN fulfillment_hold_released_at IS NULL THEN fulfillment_hold_reason END
                    AS hold_reason
             FROM orders WHERE id = $1 AND store_id = $2`,
          [id, storeId]
        )
      ).rows[0];

    const before = storeId ? await readState() : undefined;
    if (!storeId || !before) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }
    if (!['paid', 'partially_refunded'].includes(before.payment_status ?? '')) {
      return NextResponse.json(
        { success: false, error: 'Only a paid order can be sent to ShipStation.' },
        { status: 409 }
      );
    }

    if (before.hold_reason) {
      return NextResponse.json(
        { success: false, error: `This order is held back. Release it first. ${before.hold_reason}` },
        { status: 409 }
      );
    }

    await processOrderPushJob({ order_id: id, store_id: storeId });

    const after = await readState();
    if (!after?.shipstation_shipment_id) {
      return NextResponse.json(
        {
          success: false,
          error: after?.fulfillment_sync_error ?? 'This order is already being sent. Refresh in a minute.',
        },
        { status: 502 }
      );
    }
    return NextResponse.json({ success: true, data: { warning: after.fulfillment_sync_error } });
  } catch (error) {
    return adminErrorResponse(error, 'admin/orders/push');
  }
}
