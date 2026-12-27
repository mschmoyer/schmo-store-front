/** `GET /api/mobile/home` — the app's home screen for one store. */

import { NextResponse } from 'next/server';
import { withSession } from '@/lib/auth/route';
import { getMobileHome } from '@/lib/mobile/overview';
import { scheduleStoreRefresh } from '@/lib/services/afterResponse';

export const dynamic = 'force-dynamic';

/** Read the screen, then bring stock and tracking up to date as a storefront visit would. */
export const GET = withSession(async (_request, session) => {
  const home = session.storeId ? await getMobileHome(session.userId, session.storeId) : null;
  if (!home) return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
  scheduleStoreRefresh(home.store.id);
  return NextResponse.json({ success: true, data: home });
});
