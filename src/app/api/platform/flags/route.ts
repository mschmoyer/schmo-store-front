/**
 * `GET` and `PATCH /api/platform/flags` — the switches on `/platform/features`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { isPlatformFlagKey, listFlags, setFlag } from '@/lib/platform/flags';
import { SignInNotApprovedError, confirmSignInApproved } from '@/lib/shipstation/oauth';

/**
 * List every switch.
 *
 * @param request - From an operator.
 * @returns `{ flags }`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePlatformAdmin(request);
    return NextResponse.json({ success: true, data: { flags: await listFlags() } });
  } catch (error) {
    return platformErrorResponse(error, 'flags list');
  }
}

/**
 * Turn one on or off.
 *
 * ShipStation sign-in is turned on only after ShipStation agrees to register this address. Turned on
 * without that, it fails for every merchant who presses it, which is how it first shipped.
 *
 * @param request - From an operator. JSON body: `key`, `enabled`.
 * @returns `{ flags }` as they now stand, or why nothing changed.
 */
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePlatformAdmin(request);
    const body = (await request.json().catch(() => null)) as { key?: unknown; enabled?: unknown } | null;
    if (!isPlatformFlagKey(body?.key) || typeof body.enabled !== 'boolean') {
      return NextResponse.json({ success: false, error: 'There is no such feature.' }, { status: 400 });
    }

    if (body.key === 'shipstation_sign_in' && body.enabled) {
      try {
        await confirmSignInApproved(admin.userId);
      } catch (error) {
        console.error('[platform] ShipStation sign-in stays off:', error);
        const refused = error instanceof SignInNotApprovedError;
        return NextResponse.json(
          {
            success: false,
            error: refused
              ? 'Still off. ShipStation hasn’t approved our address, so signing in would fail for every merchant.'
              : 'Still off. We couldn’t check with ShipStation just now. Try again in a moment.',
          },
          { status: refused ? 409 : 502 }
        );
      }
    }

    await setFlag(body.key, body.enabled, admin.userId);
    return NextResponse.json({ success: true, data: { flags: await listFlags() } });
  } catch (error) {
    return platformErrorResponse(error, 'flag change');
  }
}
