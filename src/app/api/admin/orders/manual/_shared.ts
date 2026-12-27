/** What the routes for orders added by hand have in common. */

import { NextResponse } from 'next/server';

import { AdminApiError, adminErrorResponse } from '@/lib/api/adminError';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { requireAuth } from '@/lib/auth/session';
import { ManualOrderError, type ManualOrderAuthor } from '@/lib/billing/manual-orders';

const WINDOW_SECONDS = 10 * 60;

/** Requests allowed per person in each ten minutes. A stall on a busy day is well under both. */
const LIMITS = { preview: 120, create: 60 } as const;

const STATUS = { invalid: 400, not_found: 404, conflict: 409 } as const;

/**
 * Settle who is adding an order, from their session.
 *
 * @param request - The request.
 * @returns Them and their store.
 * @throws {AdminApiError} 404 when they have no store.
 */
export async function manualOrderAuthor(request: Request): Promise<ManualOrderAuthor> {
  const { storeId, userId } = await requireAuth(request);
  if (!storeId) throw new AdminApiError('Store not found', 404);
  return { storeId, userId, connection: null };
}

/**
 * Count one request, or refuse it.
 *
 * @param userId - Who is asking.
 * @param kind - Which budget to spend from.
 * @throws {AdminApiError} 429 when it is spent.
 */
export async function limitManualOrders(userId: string, kind: keyof typeof LIMITS): Promise<void> {
  const decision = await consumeRateLimit(`manual-order-${kind}:${userId}`, LIMITS[kind], WINDOW_SECONDS);
  if (decision.ok) return;
  const minutes = Math.ceil(decision.retryAfterSeconds / 60);
  throw new AdminApiError(`That is a lot at once. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, 429);
}

/**
 * Turn a failure into a response, keeping the words written for the merchant.
 *
 * @param error - Whatever was caught.
 * @param context - A dotted route identifier for the log.
 * @returns A JSON error response.
 */
export function manualOrderFailure(error: unknown, context: string): NextResponse {
  return error instanceof ManualOrderError
    ? NextResponse.json({ success: false, error: error.message }, { status: STATUS[error.reason] })
    : adminErrorResponse(error, context);
}
