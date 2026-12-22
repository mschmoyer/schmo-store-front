/**
 * `GET /api/onboarding/account` — where a new account lands straight after Google.
 *
 * Opens the durable onboarding record and claims any `/join` coupon, then hands over to the wizard.
 * A GET because Google's redirect is one. It is safe to repeat: the row is created once, and a coupon
 * is only attributed while the account has no store, so an existing merchant cannot be handed one by
 * following a link.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth/session';
import { PLATFORM_COUPON_COOKIE, attributeCouponFromCookie, loadOrCreateRow } from '../_lib/state';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Start onboarding for the signed-in user.
 *
 * @param request - The browser, arriving from the OAuth callback.
 * @returns A redirect to the wizard, or to `/login` when signed out.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const redirect = (path: string): NextResponse =>
    new NextResponse(null, { status: 303, headers: { Location: path } });

  const session = await getSessionFromRequest(request);
  if (!session) return redirect('/login');

  try {
    const row = await loadOrCreateRow(session);
    if (!session.storeId) await attributeCouponFromCookie(request, session, row);
  } catch (error) {
    // The wizard creates the row lazily too, so a failure here costs a coupon, not a signup.
    console.error('[onboarding/account] failed:', error);
  }

  const response = redirect('/create-store');
  response.cookies.delete(PLATFORM_COUPON_COOKIE);
  return response;
}
