/**
 * `POST /api/onboarding/shipstation` — step 3, the one that matters.
 *
 * Two shapes:
 *   `{ apiKey }`     — test the key against ShipStation, save it only if the
 *                      test actually passed.
 *   `{ skip: true }` — take the honest skip path.
 *
 * Audit alignment:
 *   - **P0-2**: the test is a real `GET https://api.shipstation.com/v2/warehouses`
 *     (see `../_lib/shipstation.ts`). There is no branch that returns success
 *     without a live response.
 *   - **P0-1**: nothing is written until that call succeeds, and the key is
 *     never echoed back — the merchant only ever sees `••••••••2f9c`. We cannot
 *     show them credentials the server will not accept, because we show them no
 *     credentials at all.
 *   - **P1-7**: the key is not logged, not even a fragment.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { requireStepUp } from '@/lib/auth/mfa/policy';
import { db } from '@/lib/database/connection';
import { getIntegration, saveCredentials } from '@/lib/shipstation/credentials';
import { ShipStationKeyError } from '@/lib/shipstation/crypto';
import { registerStoreWebhook } from '@/lib/shipstation/webhookRegistration';
import { buildState, originOf, persist, requireOnboarding } from '../_lib/state';
import { maskKey, validateShipStationKey, type FetchLike } from '../_lib/shipstation';

interface ShipStationRequest {
  apiKey?: string;
  skip?: boolean;
}

/**
 * Test-seam: routes cannot take constructor arguments, so the injectable fetch
 * hangs off the module. `validateShipStationKey` is unit-tested directly; this
 * hook exists for route-level integration tests.
 */
export const __testHooks: { fetchImpl?: FetchLike } = {};

/**
 * Whether a store is past signing up: it has a key, has gone live, or has taken an order.
 *
 * @param storeId - The caller's own store.
 * @returns True when connecting ShipStation should need a second step.
 */
async function isEstablished(storeId: string): Promise<boolean> {
  if ((await getIntegration(storeId))?.apiKey) return true;
  const result = await db.query<{ live: boolean }>(
    `SELECT is_public OR EXISTS (SELECT 1 FROM orders WHERE store_id = stores.id) AS live
       FROM stores WHERE id = $1`,
    [storeId]
  );
  return result.rows[0]?.live !== false;
}

/**
 * Validate and store the merchant's ShipStation key, or record a deliberate skip.
 *
 * @param request - JSON body: `{ apiKey }` or `{ skip: true }`
 * @returns 200 on success/skip, 400 with a specific reason when the key fails
 */
export async function POST(request: NextRequest) {
  try {
    const context = await requireOnboarding(request);
    if (!context) {
      return NextResponse.json(
        { message: 'You’ve been signed out. Sign in to pick up where you left off.' },
        { status: 401 }
      );
    }
    if (!context.row.store_id) {
      return NextResponse.json({ message: 'Name your store first.' }, { status: 409 });
    }

    const body = (await request.json().catch(() => ({}))) as ShipStationRequest;

    if (body.skip === true) {
      const row = await persist(context.row, {
        complete: 'shipstation',
        data: {
          shipstationSkipped: true,
          shipstationMaskedKey: null,
          shipstationWarehouses: null,
          shipstationPlanLimited: false,
          shipstationCheckedAt: null,
        },
        importState: {
          status: 'skipped',
          found: 0,
          total: null,
          imported: 0,
          failed: 0,
          skus: 0,
          warehouses: 0,
          page: 1,
          hasMore: false,
          error: null,
          errorAction: null,
          startedAt: null,
          finishedAt: null,
        },
      });
      return NextResponse.json({
        skipped: true,
        state: await buildState({ session: context.session, row }, originOf(request)),
      });
    }

    // The first key, during signup, needs no second step. Anything later is the same act as doing it
    // from the admin, and must not be a way around the check there: orders go to whoever's key this is.
    if (context.row.status === 'completed' || (await isEstablished(context.row.store_id))) {
      const denied = await requireStepUp(context.session);
      if (denied) return denied;
    }

    const apiKey = (body.apiKey ?? '').trim();
    const result = await validateShipStationKey(apiKey, { fetchImpl: __testHooks.fetchImpl });

    if (!result.ok) {
      // Nothing is written. The merchant's previous connection, if any, is
      // untouched — a failed test must never disconnect a working store.
      return NextResponse.json(
        { check: result, message: result.message },
        {
          status:
            result.status === 'network_error' ||
            result.status === 'timeout' ||
            result.status === 'blocked_upstream'
              ? 502
              : 400,
        }
      );
    }

    const masked = maskKey(apiKey);
    const checkedAt = new Date().toISOString();

    await saveCredentials({
      storeId: context.row.store_id,
      apiKey,
      isActive: true,
      autoSyncEnabled: true,
      autoSyncInterval: '1hour',
      configuration: {
        connectedVia: 'onboarding',
        verifiedAt: checkedAt,
        verifiedAgainst: 'GET https://api.shipstation.com/v2/warehouses',
        planLimited: result.status === 'plan_limited',
        warehouseCount: result.warehouseCount ?? null,
      },
    });
    await recordAuthEvent(
      context.session.userId,
      'shipstation_credentials_changed',
      sourceOf(request.headers)
    );

    // The key works either way; without this, tracking waits for the next sync instead of arriving.
    const webhooks = await registerStoreWebhook(context.row.store_id, originOf(request));
    if (!webhooks.ok) {
      console.warn('[onboarding/shipstation] webhook not registered:', webhooks.error);
    }

    const row = await persist(context.row, {
      complete: 'shipstation',
      data: {
        shipstationSkipped: false,
        shipstationMaskedKey: masked,
        shipstationWarehouses: result.warehouseCount ?? null,
        shipstationPlanLimited: result.status === 'plan_limited',
        shipstationCheckedAt: checkedAt,
      },
    });

    return NextResponse.json({
      check: result,
      message: 'ShipStation connected.',
      state: await buildState({ session: context.session, row }, originOf(request)),
    });
  } catch (error) {
    console.error('[onboarding/shipstation] failed:', error);
    return NextResponse.json(
      { message: 'Something broke on our end. We’ve been notified.' },
      { status: 500 }
    );
  }
}
