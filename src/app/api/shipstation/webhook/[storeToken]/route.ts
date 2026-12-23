/**
 * Per-store ShipStation webhook receiver.
 *
 * Replaces the unauthenticated, untenanted `/api/shipstation/webhook`. See
 * `src/lib/shipstation/webhookSecurity.ts` for the three checks and why they are the ones
 * ShipStation's contract can actually satisfy.
 *
 * Two properties this route guarantees, which the old one did not:
 *
 * - **No unauthenticated write.** A request without the store's shared-secret header is 401 before
 *   the body is parsed or any order is touched.
 * - **No cross-tenant write.** The store comes from the authenticated URL token, never from the
 *   payload.
 *
 * **The body is a doorbell, not data.** This handler used to accept only V1's `ITEM_*_NOTIFY`
 * messages, which V2 never sends, so every delivery was refused with a 400. The V2 payloads for the
 * events we subscribe to are undocumented, so nothing is read from them: any authenticated delivery
 * queues the same tracking sync as the Refresh button.
 */

import { NextRequest, NextResponse } from 'next/server';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import { enqueueStoreSync } from '@/lib/shipstation/syncOrchestrator';
import { WEBHOOK_EVENTS } from '@/lib/shipstation/webhookRegistration';
import { authenticateWebhook } from '@/lib/shipstation/webhookSecurity';

/** Node runtime: this route uses `crypto` and Postgres. */
export const runtime = 'nodejs';

/** Never cached. */
export const dynamic = 'force-dynamic';

/** Refuse absurd bodies before doing any work. */
const MAX_BODY_BYTES = 512 * 1024;

/**
 * Receive one ShipStation webhook.
 *
 * @param request - Incoming request.
 * @param context - Route params carrying the per-store token.
 * @returns 200 on accepted, 401 on failed authentication, 413 on an absurd body,
 *   500 when queueing failed in a way ShipStation should retry.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ storeToken: string }> }
): Promise<NextResponse> {
  const { storeToken } = await context.params;

  const rawBody = await request.text();

  if (rawBody.length > MAX_BODY_BYTES) {
    return NextResponse.json({ success: false, error: 'Payload too large' }, { status: 413 });
  }

  const auth = await authenticateWebhook(storeToken, request.headers, rawBody);

  if (!auth.ok) {
    // Deliberately uniform: never reveal whether the token matched a real store.
    return NextResponse.json({ success: false, error: auth.reason }, { status: auth.status });
  }

  try {
    await enqueueStoreSync(auth.storeId, ['shipments']);
    // No cron drains the queue on a short schedule, so run it once the 200 has gone back.
    scheduleStoreDrain(auth.storeId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Could not queue a tracking sync for a ShipStation webhook:', error);
    return NextResponse.json(
      { success: false, error: 'Webhook processing failed, will retry' },
      { status: 500 }
    );
  }
}

/**
 * Health probe for the per-store webhook endpoint.
 *
 * Answers only whether the route is alive. It does not confirm whether the token is valid, because
 * that would turn this into a token oracle.
 *
 * @returns Endpoint status.
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    status: 'active',
    endpoint: 'shipstation_webhook',
    authentication: 'per-store URL token plus shared-secret header',
    supported_events: WEBHOOK_EVENTS
  });
}
