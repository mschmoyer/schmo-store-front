/**
 * `DELETE /api/admin/connected-apps/[id]`: disconnect one app.
 *
 * Asks for no second factor and works whatever the feature switches say. Shutting a door should never be
 * the hard part.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { appHost } from '@/lib/auth/oauth/apps';
import { withSession } from '@/lib/auth/route';
import { endConnections } from '@/lib/mcp/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * End the connection. Takes effect on the app's next call.
 *
 * @param request - The request.
 * @param context - Holds the connection's `id`.
 * @returns 404 when there was nothing of this user's to end.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await params;
  return withSession(async (_request, session) => {
    const [ended] = await endConnections(session.userId, { id });
    if (!ended) {
      return NextResponse.json({ success: false, error: 'That app is already disconnected.' }, { status: 404 });
    }
    await recordAuthEvent(session.userId, 'app_disconnected', sourceOf(request.headers), { host: appHost(ended.clientId) });
    return NextResponse.json({ success: true });
  })(request);
}
