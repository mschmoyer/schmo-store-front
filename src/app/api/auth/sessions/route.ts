/**
 * `/api/auth/sessions`: where this account is signed in, what has happened to it, and how to end it.
 */

import { NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { appHost } from '@/lib/auth/oauth/apps';
import { badRequest, readBody, withSession } from '@/lib/auth/route';
import { endConnections } from '@/lib/mcp/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** List live sessions and recent activity. Session tokens are never returned. */
export const GET = withSession(async (_request, session) => {
  const [sessions, events] = await Promise.all([
    db.query(
      `SELECT id, ip_address AS "ipAddress", user_agent AS "userAgent", created_at AS "createdAt",
              id = $2 AS current
         FROM auth_sessions WHERE user_id = $1 AND expires_at > now()
        ORDER BY (id = $2) DESC, created_at DESC`,
      [session.userId, session.sessionId]
    ),
    db.query(
      `SELECT id::text, event, ip_address AS "ipAddress", created_at AS "createdAt"
         FROM auth_events WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20`,
      [session.userId]
    ),
  ]);
  return NextResponse.json({ success: true, data: { sessions: sessions.rows, events: events.rows } });
});

/**
 * End one session (`{ id }`) or every one but this (`{ others: true }`).
 *
 * `apps: true` also disconnects every app. An intruder who let one in would otherwise keep it, since an
 * app outlives the session that approved it.
 */
export const DELETE = withSession(async (request, session) => {
  const body = await readBody(request);
  const source = sourceOf(request.headers);

  if (body.others === true) {
    const ended = await db.query('DELETE FROM auth_sessions WHERE user_id = $1 AND id <> $2 RETURNING id', [
      session.userId,
      session.sessionId,
    ]);
    if (ended.rows.length > 0) {
      await recordAuthEvent(session.userId, 'other_sessions_revoked', source, { count: ended.rows.length });
    }
    const apps = body.apps === true ? await endConnections(session.userId) : [];
    for (const app of apps) {
      await recordAuthEvent(session.userId, 'app_disconnected', source, { host: appHost(app.clientId) });
    }
    return NextResponse.json({ success: true, data: { ended: ended.rows.length, apps: apps.length } });
  }

  if (typeof body.id !== 'string') return badRequest('Say which session to end.');
  const ended = await db.query('DELETE FROM auth_sessions WHERE id::text = $1 AND user_id = $2 RETURNING id', [
    body.id,
    session.userId,
  ]);
  if (ended.rows.length === 0) {
    return NextResponse.json({ success: false, error: 'That session has already ended.' }, { status: 404 });
  }
  await recordAuthEvent(session.userId, 'session_revoked', source);
  return NextResponse.json({ success: true, data: { ended: 1 } });
});
