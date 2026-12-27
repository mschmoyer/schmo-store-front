/** `/api/mobile/alerts` — what buzzes. */

import { NextResponse } from 'next/server';
import { badRequest, readBody, withSession } from '@/lib/auth/route';
import { getAlertSettings, updateAlertSettings, type AlertChange } from '@/lib/mobile/alerts';

export const dynamic = 'force-dynamic';

/** Read the settings. */
export const GET = withSession(async (_request, session) =>
  NextResponse.json({ success: true, data: await getAlertSettings(session.userId) })
);

/** Change any of `store: { id, on }`, `orderProblems` and `showDetails`; returns the result. */
export const PUT = withSession(async (request, session) => {
  const body = await readBody(request);
  const change: AlertChange = {};

  if (body.store !== undefined) {
    const store = body.store as { id?: unknown; on?: unknown } | null;
    if (typeof store?.id !== 'string' || typeof store.on !== 'boolean') return badRequest('Say which store, and on or off.');
    change.store = { id: store.id, on: store.on };
  }
  for (const key of ['orderProblems', 'showDetails'] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return badRequest('Alerts are either on or off.');
    change[key] = value;
  }

  await updateAlertSettings(session.userId, change);
  return NextResponse.json({ success: true, data: await getAlertSettings(session.userId) });
});
