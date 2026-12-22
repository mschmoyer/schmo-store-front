/**
 * `GET /api/admin/auth/verify` — who is signed in, for the admin and platform shells.
 */

import { NextResponse } from 'next/server';
import { PLATFORM_MFA_WINDOW_MS, checkStepUp } from '@/lib/auth/mfa/policy';
import { withSession } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
        storeId: user.storeId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        store: { id: user.storeId, name: user.storeName, slug: user.storeSlug },
      },
    },
  })
);
