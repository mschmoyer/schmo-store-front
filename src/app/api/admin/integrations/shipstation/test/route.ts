/**
 * "Test Connection" for the ShipStation setup screen — now a real one.
 *
 * Every check in the previous version of this file was a local regex or length test. The comments
 * said so outright ("we'll simulate"), and an API key of thirty-two letter `a`s passed as
 * "ready for integration" (audit P0-2). The first time a merchant's invalid or revoked key was
 * actually exercised was a live customer checkout.
 *
 * This version calls ShipStation (`connectionTest.ts`).
 *
 * The credential tested is whichever the merchant is about to use: the key in the request body when
 * supplied, otherwise the key or sign-in already stored. That closes the other half of the old gap, where the
 * screen could report success for a key that was never the one in use.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { runConnectionTest } from '@/lib/shipstation/connectionTest';
import { ShipStationKeyError } from '@/lib/shipstation/crypto';
import { getIntegration } from '@/lib/shipstation/credentials';

/** Node runtime: encryption and Postgres. */
export const runtime = 'nodejs';

/**
 * POST — test the merchant's ShipStation credentials against the live API.
 *
 * @param request - Incoming request. Optional `apiKey` in the body tests an unsaved key.
 * @returns The test result.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = await requireAuth(request);

    const storeResult = await db.query<{ id: string }>(
      'SELECT id FROM stores WHERE owner_id = $1 ORDER BY created_at, id LIMIT 1',
      [user.userId]
    );
    const storeId = storeResult.rows[0]?.id;

    if (!storeId) {
      return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as { apiKey?: string };

    const typed = body.apiKey?.trim();
    const credential = typed || (await getIntegration(storeId))?.credential || null;

    const result = await runConnectionTest(credential);

    return NextResponse.json({ success: result.success, data: result });
  } catch (error) {
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      );
    }

    if (error instanceof ShipStationKeyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 503 });
    }

    console.error('ShipStation connection test failed:', error);
    return NextResponse.json(
      { success: false, error: 'Connection test failed' },
      { status: 500 }
    );
  }
}
