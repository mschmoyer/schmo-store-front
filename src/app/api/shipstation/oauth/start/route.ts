/**
 * `POST /api/shipstation/oauth/start` — begin "Connect with ShipStation".
 *
 * Returns ShipStation's address rather than redirecting, so the button can ask for a second step or say
 * why it did not work.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireOnboarding, requireStepUpToConnect } from '@/app/api/onboarding/_lib/state';
import { getAuthOrigin } from '@/lib/auth/env';
import { requireStepUp } from '@/lib/auth/mfa/policy';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { readBody } from '@/lib/auth/route';
import { getSessionFromRequest } from '@/lib/auth/session';
import { isFlagOn } from '@/lib/platform/flags';
import { isEncryptionConfigured } from '@/lib/shipstation/crypto';
import { SignInNotApprovedError, startSignIn, type ReturnTo } from '@/lib/shipstation/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_AVAILABLE = 'Signing in to ShipStation isn’t available yet. Connect with an API key instead.';

/**
 * Refuse with one sentence.
 *
 * @param status - HTTP status.
 * @param error - What to tell the merchant.
 * @returns The response.
 */
function refuse(status: number, error: string): NextResponse {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * Start a sign-in for the caller's own store.
 *
 * @param request - Optional JSON body: `returnTo`, `admin` (default) or `onboarding`.
 * @returns `{ url }` to send the browser to.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return refuse(401, 'Sign in again to connect ShipStation.');

    const returnTo: ReturnTo = (await readBody(request)).returnTo === 'onboarding' ? 'onboarding' : 'admin';
    let storeId = session.storeId;
    let denied: NextResponse | null;
    if (returnTo === 'onboarding') {
      const context = await requireOnboarding(request);
      storeId = context?.row.store_id ?? undefined;
      denied = context && storeId ? await requireStepUpToConnect(context) : null;
    } else {
      denied = await requireStepUp(session);
    }
    if (!storeId) return refuse(409, 'Name your store first.');
    if (denied) return denied;

    if (!(await isFlagOn('shipstation_sign_in'))) return refuse(409, NOT_AVAILABLE);

    // ShipStation returns to the canonical host, where a session cookie set on another one is not sent.
    const canonical = new URL(getAuthOrigin());
    if (request.headers.get('host') !== canonical.host) {
      return refuse(409, `Open this page at ${canonical.origin} to connect, or use an API key.`);
    }
    if (!isEncryptionConfigured()) {
      return refuse(503, 'This server cannot store ShipStation connections yet: SHIPSTATION_ENCRYPTION_KEY is not set.');
    }
    const limit = await consumeRateLimit(`shipstation-connect:${session.userId}`, 20, 10 * 60);
    if (!limit.ok) return refuse(429, 'Too many attempts. Wait a few minutes and try again.');

    const url = await startSignIn({ storeId, userId: session.userId, returnTo });
    return NextResponse.json({ success: true, url });
  } catch (error) {
    console.error('[shipstation/oauth] could not start a sign-in:', error);
    if (error instanceof SignInNotApprovedError) return refuse(409, NOT_AVAILABLE);
    return refuse(502, 'We couldn’t open ShipStation’s sign-in. Try again in a moment, or use an API key.');
  }
}
