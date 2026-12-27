/** `GET /api/mobile/stores` — every store the signed-in person owns, for the app's store switcher. */

import { NextResponse } from 'next/server';
import { withSession } from '@/lib/auth/route';
import { listMobileStores } from '@/lib/mobile/overview';

export const dynamic = 'force-dynamic';

/** List them, whichever store the request names. */
export const GET = withSession(async (_request, session) =>
  NextResponse.json({
    success: true,
    data: { email: session.email, stores: await listMobileStores(session.userId) },
  })
);
