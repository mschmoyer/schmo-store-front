/**
 * `/api/auth/mfa/verify` — prove a second factor for this session.
 *
 * GET issues a passkey challenge; POST takes a passkey answer or a typed code.
 */

import { NextResponse } from 'next/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { finishPasskeyVerification, startPasskeyVerification } from '@/lib/auth/mfa/passkeys';
import { markMfaVerified } from '@/lib/auth/mfa/policy';
import { checkCode } from '@/lib/auth/mfa/verify';
import { badRequest, readBody, withSession } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Issue a passkey challenge; `data` is `null` when the caller has no passkey. */
export const GET = withSession(async (_request, session) =>
  NextResponse.json({ success: true, data: await startPasskeyVerification(session) })
);

/** Check the factor, and mark this session verified. */
export const POST = withSession(async (request, session) => {
  const body = await readBody(request);
  const source = sourceOf(request.headers);

  if (body.passkey && typeof body.passkey === 'object') {
    if (!(await finishPasskeyVerification(session, body.passkey as AuthenticationResponseJSON))) {
      await recordAuthEvent(session.userId, 'mfa_failed', source, { method: 'passkey' });
      return badRequest('That passkey wasn’t accepted. Try again.');
    }
  } else if (typeof body.code === 'string' && body.code.trim()) {
    const check = await checkCode(session, body.code, source);
    if (!check.ok) {
      return check.retryAfterSeconds
        ? NextResponse.json(
            { success: false, error: 'Too many attempts. Wait a while, or use a passkey.' },
            { status: 429, headers: { 'Retry-After': String(check.retryAfterSeconds) } }
          )
        : badRequest('That code didn’t work. Each code can be used once.');
    }
  } else {
    return badRequest('Enter a code.');
  }

  await markMfaVerified(session);
  await recordAuthEvent(session.userId, 'mfa_verified', source);
  return NextResponse.json({ success: true });
});
