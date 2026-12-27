/** `GET /api/admin/connected-apps`: the assistants this merchant has let in, and what each did lately. */

import { NextResponse } from 'next/server';
import { withSession } from '@/lib/auth/route';
import { canUseMcp } from '@/lib/mcp/access';
import type { ConnectedApps } from '@/lib/mcp/connected-app';
import { listConnections } from '@/lib/mcp/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** List live connections, or say that this person cannot have any yet. */
export const GET = withSession(async (_request, session) => {
  const available = await canUseMcp(session.isAdmin);
  const data: ConnectedApps = { available, apps: available ? await listConnections(session.userId) : [] };
  return NextResponse.json({ success: true, data });
});
