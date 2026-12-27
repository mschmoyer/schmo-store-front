/**
 * `GET /api/auth/mobile/authorize?challenge=…` — where the phone app's sign-in sheet starts and ends.
 *
 * Opened first by the app, which goes to `/login`, and again by `/login` once someone has signed in,
 * which goes back to the app.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthOrigin } from '@/lib/auth/env';
import { isChallenge, isFreshSignIn, issueMobileCode } from '@/lib/auth/mobile';
import { getSessionFromHeaders } from '@/lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Send the visitor to sign in, or back to the app.
 *
 * @param request - Carries `challenge`, the app's PKCE S256 challenge.
 * @returns A redirect.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const challenge = request.nextUrl.searchParams.get('challenge');
  if (!isChallenge(challenge)) {
    return NextResponse.json({ success: false, error: 'Start signing in from the app.' }, { status: 400 });
  }

  const session = await getSessionFromHeaders(request.headers);
  const target =
    session && isFreshSignIn(session.signedInAt)
      ? await issueMobileCode(session.userId, challenge)
      : `${getAuthOrigin()}/login?next=${encodeURIComponent(`/api/auth/mobile/authorize?challenge=${challenge}`)}`;

  return NextResponse.redirect(target, { status: 303, headers: { 'Cache-Control': 'no-store' } });
}
