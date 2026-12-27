/** `/api/mobile/device` — the phone this session's alerts go to. */

import { NextResponse } from 'next/server';
import { badRequest, readBody, withSession } from '@/lib/auth/route';
import { db } from '@/lib/database/connection';
import { registerDevice } from '@/lib/mobile/alerts';

export const dynamic = 'force-dynamic';

/** Register the phone: `{ token, environment }`. The app repeats this on every launch. */
export const POST = withSession(async (request, session) => {
  const { token, environment } = await readBody(request);
  // Hex only: it becomes part of the address we ask Apple for.
  if (typeof token !== 'string' || !/^[0-9a-f]{64,200}$/i.test(token)) return badRequest('That is not a device token.');
  if (environment !== 'sandbox' && environment !== 'production') return badRequest('Unknown environment.');

  await registerDevice(session.userId, session.sessionId, token.toLowerCase(), environment);
  return NextResponse.json({ success: true });
});

/** Stop alerts to this phone without signing out. */
export const DELETE = withSession(async (_request, session) => {
  await db.query('DELETE FROM push_devices WHERE session_id = $1 AND user_id = $2', [session.sessionId, session.userId]);
  return NextResponse.json({ success: true });
});
