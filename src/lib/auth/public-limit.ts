/**
 * Throttling for endpoints a shopper calls without signing in.
 */

import { NextResponse } from 'next/server';
import { hashClientIp } from '@/lib/analytics/storefront-clicks';
import { sourceOf } from './events';
import { consumeRateLimit } from './rate-limit';

/**
 * Count one call from this address.
 *
 * Limits are per IP and deliberately loose, because a café or an office shares one. They are there to
 * make guessing coupon codes and testing stolen cards slow, not to police shoppers. The address is hashed:
 * the privacy page says shoppers' addresses are not kept.
 *
 * @param request - The incoming request.
 * @param name - Which budget to spend from.
 * @param limit - Calls allowed per ten minutes.
 * @returns A 429 to return immediately, or `null` to proceed.
 */
export async function limitByIp(request: Request, name: string, limit: number): Promise<NextResponse | null> {
  const decision = await consumeRateLimit(`${name}:${hashClientIp(sourceOf(request.headers).ip) ?? 'unknown'}`, limit, 10 * 60);
  if (decision.ok) return null;
  return NextResponse.json(
    { success: false, error: 'Too many attempts. Wait a few minutes and try again.' },
    { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds) } }
  );
}
