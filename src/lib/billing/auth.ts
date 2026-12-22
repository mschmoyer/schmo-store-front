/**
 * Authentication helpers for the billing API routes, over `src/lib/auth/session.ts`.
 */

import { NextResponse } from 'next/server';
import { requireStepUp } from '@/lib/auth/mfa/policy';
import { getSessionFromRequest, type UserSession } from '@/lib/auth/session';

/** A signed-in merchant plus the store they own. */
export interface MerchantContext {
  readonly userId: string;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly storeId: string;
  readonly storeSlug: string;
  readonly storeName: string;
}

/** Either a resolved merchant, or the response to return to the caller. */
export type MerchantResult =
  | { readonly ok: true; readonly merchant: MerchantContext }
  | { readonly ok: false; readonly response: NextResponse };

/**
 * Resolve the signed-in user from a request, from its cookie.
 *
 * @param request - The inbound request.
 * @returns The user session, or `null` when unauthenticated.
 */
export async function getUserSession(request: Request): Promise<UserSession | null> {
  return getSessionFromRequest(request);
}

/**
 * Require an authenticated store owner.
 *
 * Returns a 401 response (never a 500) when the caller is anonymous, and a 403 when the session is
 * valid but carries no store.
 *
 * @param request - The inbound request.
 * @param options - `stepUp` also requires a recent second factor, for anything touching payouts.
 * @returns A {@link MerchantResult}.
 */
export async function requireMerchant(
  request: Request,
  options: { stepUp?: boolean } = {}
): Promise<MerchantResult> {
  let session: UserSession | null = null;

  try {
    session = await getUserSession(request);
  } catch {
    session = null;
  }

  if (!session?.userId) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      ),
    };
  }

  const { storeId, storeSlug = '', storeName = '' } = session;

  if (!storeId) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: 'No store is associated with this account' },
        { status: 403 }
      ),
    };
  }

  if (options.stepUp) {
    const denied = await requireStepUp(session);
    if (denied) return { ok: false, response: denied };
  }

  return {
    ok: true,
    merchant: {
      userId: session.userId,
      email: session.email,
      firstName: session.firstName,
      lastName: session.lastName,
      storeId,
      storeSlug,
      storeName,
    },
  };
}
