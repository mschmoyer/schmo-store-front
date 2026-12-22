/**
 * `/api/auth/mfa/totp` — add (POST, then PUT with a code) or remove (DELETE) an authenticator app.
 */

import { NextResponse } from 'next/server';
import { toDataURL } from 'qrcode';
import { sourceOf } from '@/lib/auth/events';
import { afterFactorAdded, afterFactorRemoved } from '@/lib/auth/mfa/enroll';
import { checkCanEnroll, mfaDenied, requireStepUp } from '@/lib/auth/mfa/policy';
import { removeTotp, startTotp } from '@/lib/auth/mfa/totp';
import { checkCode } from '@/lib/auth/mfa/verify';
import { readBody, withSession } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Issue a secret to scan. Inactive until confirmed. */
export const POST = withSession(async (_request, session) => {
  const denial = await checkCanEnroll(session);
  if (denial) return mfaDenied(denial);

  const started = await startTotp(session.userId, session.email);
  if (!started) {
    return NextResponse.json(
      { success: false, error: 'You already have an authenticator app. Remove it before adding another.' },
      { status: 409 }
    );
  }
  return NextResponse.json({
    success: true,
    data: { secret: started.secret, qrCode: await toDataURL(started.uri, { margin: 1, width: 208 }) },
  });
});

/** Activate it, given a first correct code. */
export const PUT = withSession(async (request, session) => {
  const denial = await checkCanEnroll(session);
  if (denial) return mfaDenied(denial);

  const { code } = await readBody(request);
  const source = sourceOf(request.headers);
  const check = await checkCode(session, typeof code === 'string' ? code : '', source, 'enroll');
  if (!check.ok) {
    return NextResponse.json(
      {
        success: false,
        error: check.retryAfterSeconds
          ? 'Too many attempts. Wait a few minutes and try again.'
          : 'That code didn’t match. Check your phone’s clock and try the next one.',
      },
      { status: check.retryAfterSeconds ? 429 : 400 }
    );
  }
  const backupCodes = await afterFactorAdded(session, 'totp_added', source);
  return NextResponse.json({ success: true, data: { backupCodes } });
});

/** Remove it. */
export const DELETE = withSession(async (request, session) => {
  const denied = await requireStepUp(session);
  if (denied) return denied;

  if (!(await removeTotp(session.userId))) {
    return NextResponse.json({ success: false, error: 'No authenticator app is set up.' }, { status: 404 });
  }
  await afterFactorRemoved(session, 'totp_removed', sourceOf(request.headers));
  return NextResponse.json({ success: true });
});
