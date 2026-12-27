/** `GET /api/mobile/store` — how one store stands with ShipStation, for the app's Store tab. */

import { NextResponse } from 'next/server';
import { withSession } from '@/lib/auth/route';
import { db } from '@/lib/database/connection';

export const dynamic = 'force-dynamic';

/** Whether ShipStation is connected, and when stock last synced. Reads our record, not ShipStation. */
export const GET = withSession(async (_request, session) => {
  if (!session.storeId) {
    return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
  }
  const { rows } = await db.query<{
    connected: boolean;
    signed_out: boolean;
    last_sync_at: Date | null;
    sync_status: string | null;
  }>(
    `SELECT is_active AND has_credentials AS connected, oauth_rejected_at IS NOT NULL AS signed_out,
            last_sync_at, sync_status
       FROM store_integrations WHERE store_id = $1 AND integration_type = 'shipstation'`,
    [session.storeId]
  );
  const row = rows[0];
  return NextResponse.json({
    success: true,
    data: {
      shipstation: {
        connected: row?.connected === true,
        needsAttention: row?.connected === true && (row.signed_out || row.sync_status === 'failed'),
        lastSyncAt: row?.last_sync_at ? new Date(row.last_sync_at).toISOString() : null,
      },
    },
  });
});
