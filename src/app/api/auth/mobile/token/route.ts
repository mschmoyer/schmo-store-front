/** `POST /api/auth/mobile/token` — the phone app trades its one-time code for a session. */

import { NextRequest, NextResponse } from 'next/server';
import { sourceOf } from '@/lib/auth/events';
import { redeemMobileCode } from '@/lib/auth/mobile';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { badRequest, readBody } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Redeem a code.
 *
 * Needs no session or origin: the code and the verifier are the proof.
 *
 * @param request - JSON body: `code` and `verifier`.
 * @returns `{ token }`, to be sent as `Authorization: Bearer`.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const source = sourceOf(request.headers);
    const limit = await consumeRateLimit(`mobile-token:${source.ip ?? 'unknown'}`, 20, 300);
    if (!limit.ok) {
      return NextResponse.json(
        { success: false, error: 'Too many attempts. Wait a few minutes and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const { code, verifier } = await readBody(request);
    if (typeof code !== 'string' || typeof verifier !== 'string') return badRequest('Start signing in again.');

    // Named here rather than taken from the header, which is what /admin/security shows the owner.
    const token = await redeemMobileCode(code, verifier, { ...source, userAgent: 'RebelShops app (iPhone)' });
    if (!token) {
      return NextResponse.json(
        { success: false, error: 'That sign-in has expired. Start again.' },
        { status: 401 }
      );
    }
    return NextResponse.json({ success: true, data: { token } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[auth] mobile sign-in failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ success: false, error: 'Something broke on our end.' }, { status: 500 });
  }
}
