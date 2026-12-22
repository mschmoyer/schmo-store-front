/**
 * `/api/auth/mfa/passkeys` — add (POST for options, then PUT the answer) or remove (DELETE) a passkey.
 */

import { NextResponse } from 'next/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { sourceOf } from '@/lib/auth/events';
import { afterFactorAdded, afterFactorRemoved } from '@/lib/auth/mfa/enroll';
import { finishPasskeyRegistration, removePasskey, startPasskeyRegistration } from '@/lib/auth/mfa/passkeys';
import { checkCanEnroll, mfaDenied, requireStepUp } from '@/lib/auth/mfa/policy';
import { badRequest, readBody, withSession } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Issue a challenge for the browser to create a passkey against. */
export const POST = withSession(async (_request, session) => {
  const denial = await checkCanEnroll(session);
  if (denial) return mfaDenied(denial);
  return NextResponse.json({ success: true, data: await startPasskeyRegistration(session) });
});

/** Verify and store what the browser made. */
export const PUT = withSession(async (request, session) => {
  const denial = await checkCanEnroll(session);
  if (denial) return mfaDenied(denial);

  const { response, name } = await readBody(request);
  if (!response || typeof response !== 'object') return badRequest('No passkey was received.');
  const label = (typeof name === 'string' && name.trim().slice(0, 60)) || 'Passkey';

  if (!(await finishPasskeyRegistration(session, response as RegistrationResponseJSON, label))) {
    return badRequest('That passkey could not be verified. Try again.');
  }
  const backupCodes = await afterFactorAdded(session, 'passkey_added', sourceOf(request.headers));
  return NextResponse.json({ success: true, data: { backupCodes } });
});

/** Remove one. */
export const DELETE = withSession(async (request, session) => {
  const denied = await requireStepUp(session);
  if (denied) return denied;

  const { id } = await readBody(request);
  if (typeof id !== 'string' || !(await removePasskey(session.userId, id))) {
    return NextResponse.json({ success: false, error: 'That passkey no longer exists.' }, { status: 404 });
  }
  await afterFactorRemoved(session, 'passkey_removed', sourceOf(request.headers));
  return NextResponse.json({ success: true });
});
