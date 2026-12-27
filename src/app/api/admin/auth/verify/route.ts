/**
 * `GET /api/admin/auth/verify` — who is signed in, for the admin and platform shells.
 */

import { NextResponse } from 'next/server';
import { PLATFORM_MFA_WINDOW_MS, checkStepUp } from '@/lib/auth/mfa/policy';
import { withSession } from '@/lib/auth/route';
import { canUseMcp } from '@/lib/mcp/access';
import { mcpAddress } from '@/lib/mcp/address';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The address to connect an assistant to.
 *
 * Asked here because the shell already waits for this call: links to it can then be drawn or left out
 * from the start, instead of popping in. A failed lookup hides them and must not fail the call, which
 * would lock every merchant out of the admin.
 *
 * @param isAdmin - `users.is_admin`.
 * @returns The address, or null when this person may not connect one.
 */
async function mcpAddressFor(isAdmin: boolean): Promise<string | null> {
  try {
    return (await canUseMcp(isAdmin)) ? mcpAddress() : null;
  } catch (error) {
    console.error('[verify] could not read whether assistants are switched on:', error);
    return null;
  }
}

/**
 * Describe the signed-in user.
 *
 * `isAdmin` and `platformMfa` only decide what the shell draws. Every `/api/platform/*` route checks
 * both again, so a client that forges them gets chrome around a wall of 403s.
 */
export const GET = withSession(async (_request, user) =>
  NextResponse.json({
    success: true,
    data: {
      user: {
        id: user.userId,
        isAdmin: user.isAdmin,
        platformMfa: user.isAdmin ? await checkStepUp(user, PLATFORM_MFA_WINDOW_MS) : null,
        mcpAddress: await mcpAddressFor(user.isAdmin),
        storeId: user.storeId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        store: { id: user.storeId, name: user.storeName, slug: user.storeSlug },
      },
    },
  })
);
