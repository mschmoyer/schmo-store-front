/**
 * `GET /api/shipstation/oauth/callback` — ShipStation sends the merchant back here.
 *
 * The second step was asked for when this began, and the attempt is tied to that user, so it is not asked
 * for again. Nothing is stored until ShipStation has answered a real request with the new sign-in: a
 * failure leaves whatever connected the store before in place.
 */

import { NextRequest, NextResponse } from 'next/server';
import { persist, requireOnboarding } from '@/app/api/onboarding/_lib/state';
import { getAuthOrigin } from '@/lib/auth/env';
import { getSessionFromRequest } from '@/lib/auth/session';
import type { SignInOutcome } from '@/components/shipstation/outcomes';
import { runConnectionTest } from '@/lib/shipstation/connectionTest';
import { getIntegrationSummary, unsavedSession } from '@/lib/shipstation/credentials';
import { claimSignIn, redeemCode, type ReturnTo, type SignInAttempt } from '@/lib/shipstation/oauth';
import { saveConnection } from '@/lib/shipstation/saveConnection';
import { webhookBaseUrl } from '@/lib/shipstation/webhookRegistration';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Several calls to ShipStation, with the merchant watching. */
export const maxDuration = 120;

const DESTINATIONS: Record<ReturnTo, string> = {
  admin: '/admin/integrations',
  onboarding: '/create-store',
};

/**
 * Send the merchant back to where they started, saying how it went.
 *
 * @param returnTo - Where they started.
 * @param outcome - How it went.
 * @param trackingUnconfirmed - Connected, but ShipStation did not agree to tell us when orders ship.
 * @returns The redirect.
 */
function back(returnTo: ReturnTo, outcome: SignInOutcome, trackingUnconfirmed = false): NextResponse {
  const url = new URL(DESTINATIONS[returnTo], getAuthOrigin());
  url.searchParams.set('shipstation', outcome);
  if (trackingUnconfirmed) url.searchParams.set('tracking', 'unconfirmed');
  const response = NextResponse.redirect(url, 303);
  // The address holds a sign-in code. It is spent, but it has no business in a referrer or a cache.
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/**
 * Turn a returned code into a saved connection.
 *
 * @param request - ShipStation's redirect.
 * @param userId - The signed-in merchant.
 * @param attempt - The sign-in they started.
 * @param code - ShipStation's code.
 * @returns The redirect back.
 */
async function connect(
  request: NextRequest,
  userId: string,
  attempt: SignInAttempt,
  code: string
): Promise<NextResponse> {
  const { storeId, returnTo } = attempt;
  const oauth = await redeemCode(attempt, {
    code,
    iss: request.nextUrl.searchParams.get('iss') ?? undefined,
  });

  const test = await runConnectionTest(unsavedSession(storeId, oauth));
  if (!test.success) {
    console.warn(`[shipstation/oauth] sign-in for store ${storeId} could not read the account:`, test.message);
    return back(returnTo, 'unusable');
  }

  const planLimited = test.details.warehousesFound === undefined;
  const warehouseCount = test.details.warehousesFound ?? null;
  const checkedAt = new Date().toISOString();
  const baseUrl = webhookBaseUrl(request);
  const before = await getIntegrationSummary(storeId, baseUrl);
  const registration = await saveConnection(
    {
      storeId,
      oauth,
      isActive: true,
      // A new connection keeps itself fresh; reconnecting leaves the merchant's choice alone.
      autoSyncEnabled: before.connected ? undefined : true,
      configuration: {
        connectedVia: returnTo,
        verifiedAt: checkedAt,
        verifiedAgainst: 'get_warehouses at mcp.shipstation.com',
        planLimited,
        warehouseCount,
      },
    },
    { userId, headers: request.headers, baseUrl }
  );

  if (returnTo === 'onboarding') {
    const context = await requireOnboarding(request);
    if (context?.row.store_id === storeId) {
      await persist(context.row, {
        complete: 'shipstation',
        data: {
          shipstationSkipped: false,
          shipstationMaskedKey: null,
          shipstationWarehouses: warehouseCount,
          shipstationPlanLimited: planLimited,
          shipstationCheckedAt: checkedAt,
        },
      });
    }
  }
  return back(returnTo, 'connected', registration?.ok === false);
}

/**
 * Finish a sign-in.
 *
 * @param request - Carries `state` and either `code` or `error`.
 * @returns A redirect to where the merchant started.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  let returnTo: ReturnTo = 'admin';
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.redirect(
        new URL(`/login?next=${encodeURIComponent('/admin/integrations?shipstation=expired')}`, getAuthOrigin()),
        303
      );
    }

    const attempt = await claimSignIn(params.get('state') ?? '', session.userId);
    if (!attempt) return back(returnTo, 'expired');
    returnTo = attempt.returnTo;
    if (attempt.expired) return back(returnTo, 'expired');

    const code = params.get('code');
    if (!code) return back(returnTo, params.get('error') === 'access_denied' ? 'declined' : 'failed');
    return await connect(request, session.userId, attempt, code);
  } catch (error) {
    // The message only: a failed exchange can carry the request that failed.
    console.error('[shipstation/oauth] could not finish a sign-in:', error instanceof Error ? error.message : 'unknown');
    return back(returnTo, 'failed');
  }
}
