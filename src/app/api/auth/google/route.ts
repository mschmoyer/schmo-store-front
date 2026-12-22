/**
 * `POST /api/auth/google` — start signing in.
 *
 * Returns Google's URL rather than redirecting, so the button can show why it did not work.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuth } from '@/lib/auth/auth';
import { getAuthOrigin, getGoogleCredentials } from '@/lib/auth/env';
import { sourceOf } from '@/lib/auth/events';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { isSameOriginRequest, safeReturnPath } from '@/lib/auth/request-origin';
import { readBody } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Create the OAuth state and hand back Google's consent URL.
 *
 * @param request - Optional JSON body: `next`, a same-site path to land on.
 * @returns `{ url }`, with the state cookie set.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ success: false, error: 'Request refused' }, { status: 403 });
  }
  if (!getGoogleCredentials()) {
    return NextResponse.json(
      { success: false, code: 'GOOGLE_NOT_CONFIGURED', error: 'Google sign-in is not set up on this server yet.' },
      { status: 503 }
    );
  }

  try {
    const { next } = await readBody(request);

    // The callback returns to the canonical host, where a state cookie set on `www.` is not sent.
    // Move there first rather than failing after the user has picked an account.
    const canonical = new URL(getAuthOrigin());
    if (request.headers.get('host') !== canonical.host) {
      return NextResponse.json({ success: true, url: `${canonical.origin}/login` });
    }

    const limit = await consumeRateLimit(`signin:${sourceOf(request.headers).ip ?? 'unknown'}`, 30, 10 * 60);
    if (!limit.ok) {
      return NextResponse.json(
        { success: false, error: 'Too many attempts. Wait a few minutes and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const landing = safeReturnPath(next, '/admin');
    const { headers, response } = await getAuth().api.signInSocial({
      body: {
        provider: 'google',
        callbackURL: landing,
        // A new user has no store, so wherever they were headed, the wizard comes first.
        newUserCallbackURL: '/api/onboarding/account',
        errorCallbackURL: '/login',
        disableRedirect: true,
      },
      headers: request.headers,
      returnHeaders: true,
    });

    const result = NextResponse.json({ success: true, url: response.url });
    for (const cookie of headers.getSetCookie()) result.headers.append('Set-Cookie', cookie);
    return result;
  } catch (error) {
    console.error('[auth] could not start Google sign-in:', error);
    return NextResponse.json(
      { success: false, error: 'We could not start sign-in. Try again in a moment.' },
      { status: 500 }
    );
  }
}
