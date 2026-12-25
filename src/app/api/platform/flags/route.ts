/**
 * `GET` and `PATCH /api/platform/flags` — the switches on `/platform/features`.
 */

import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { isPlatformFlagKey, listFlags, setFlag, type PlatformFlagKey } from '@/lib/platform/flags';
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
 * Redraw the shared pages that say whether assistants can connect: the footer and the sitemap link to
 * `/docs`, and are otherwise built once per deploy. The switch is already saved, so a failure here is
 * logged and not reported as the change failing.
 *
 * @param key - The switch that changed.
 */
function redrawSharedPages(key: PlatformFlagKey): void {
  if (key !== 'mcp_everyone' && key !== 'mcp_operators') return;
  try {
    revalidatePath('/', 'layout');
    revalidatePath('/sitemap.xml');
  } catch (error) {
    console.error('[platform] could not redraw the marketing pages after a switch:', error);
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
    redrawSharedPages(body.key);
    return NextResponse.json({ success: true, data: { flags: await listFlags() } });
  } catch (error) {
    return platformErrorResponse(error, 'flag change');
  }
}
