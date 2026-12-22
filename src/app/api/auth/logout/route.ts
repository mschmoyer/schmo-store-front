/**
 * `POST /api/auth/logout` — end this session.
 *
 * Deletes the row, so a copy of the cookie dies with it, then clears the cookie. Always clears the
 * cookie, but reports a failed delete: a copy of that cookie would still work.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { getSessionFromRequest } from '@/lib/auth/session';
import { clearSessionCookie } from '@/lib/auth/session-cookie';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sign the browser out.
 *
 * @param request - The inbound request.
 * @returns JSON confirming it, or a 503 when the session row could not be deleted.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await getSessionFromRequest(request);
    if (session) {
      await db.query('DELETE FROM auth_sessions WHERE id = $1 AND user_id = $2', [
        session.sessionId,
        session.userId,
      ]);
      await recordAuthEvent(session.userId, 'signed_out', sourceOf(request.headers));
    }
  } catch (error) {
    console.error('[auth] could not revoke session on logout:', error);
    return clearSessionCookie(
      NextResponse.json({ success: false, error: 'Signed out here, but the session could not be ended.' }, { status: 503 })
    );
  }
  return clearSessionCookie(NextResponse.json({ success: true, message: 'Signed out' }));
}
