/**
 * GET /api/connect/refresh
 *
 * Stripe redirects here when an Account Link expires or is reused. Account Links are single-use, so
 * the fix is to mint a new one and send the merchant straight back into onboarding.
 *
 * The link it mints opens a merchant's payout details, so it is held to the same bar as
 * `/api/connect/onboard`: signed in, second factor recent, and the account must be this store's own.
 * Anyone short of that lands back on the page with the Connect button, which asks for what is missing.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireMerchant } from '@/lib/billing/auth';
import { getPaymentAccountForStore } from '@/lib/billing/payment-accounts';
import { getAppBaseUrl, tryGetStripe } from '@/lib/stripe/client';
import { createOnboardingLink, resolveConnectReturnPath } from '@/lib/stripe/connect';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mint a replacement onboarding link and redirect to it.
 *
 * @param request - The inbound request, carrying `?account=acct_...`.
 * @returns A redirect to Stripe, or back to `/admin/billing` when the account is unknown.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const accountId = request.nextUrl.searchParams.get('account')?.trim();
  const destination = resolveConnectReturnPath(request.nextUrl.searchParams.get('next'));
  const baseUrl = getAppBaseUrl();

  if (accountId) {
    try {
      const auth = await requireMerchant(request, { stepUp: true });
      const own = auth.ok ? await getPaymentAccountForStore(auth.merchant.storeId) : null;
      const known = own?.stripeAccountId === accountId;
      const stripe = known ? tryGetStripe('connect refresh') : null;

      if (known && stripe) {
        const link = await createOnboardingLink(
          accountId,
          'account_onboarding',
          stripe,
          destination
        );
        return NextResponse.redirect(link.url);
      }
    } catch (error) {
      console.error('Connect refresh link failed:', error);
    }
  }

  return NextResponse.redirect(`${baseUrl}${destination}?connect=refresh_failed`);
}
