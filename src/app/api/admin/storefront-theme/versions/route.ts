/**
 * GET /api/admin/storefront-theme/versions
 * GET /api/admin/storefront-theme/versions?page=about
 *
 * The last published versions of the home page (with the theme and menus), or of one custom page.
 */

import { NextRequest, NextResponse } from 'next/server';

import { requireAuth } from '@/lib/auth/session';
import { listPublishedVersions } from '@/lib/storefront-theme/versions.db';

import { badRequest, resolveStoreId, unauthorized } from '../auth';

export const dynamic = 'force-dynamic';

/**
 * List versions, newest first.
 * @param request - Incoming request, with an optional `page` slug
 * @returns The versions; empty for a page that was never published or is not this store's
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  let storeId: string | null;
  try {
    storeId = resolveStoreId(await requireAuth(request));
  } catch {
    return unauthorized();
  }
  if (!storeId) return badRequest('This account is not linked to a store.');

  try {
    const page = new URL(request.url).searchParams.get('page');
    const versions = await listPublishedVersions(storeId, page || null);
    return NextResponse.json({ success: true, data: { versions } });
  } catch (error) {
    console.error('Failed to list published versions:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to load the version history.' },
      { status: 500 },
    );
  }
}
