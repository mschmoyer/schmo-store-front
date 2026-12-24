/**
 * POST /api/admin/storefront-theme/versions/[id]/restore
 *
 * Copies a published version into the draft it came from. The live shop does not change until the
 * merchant publishes.
 */

import { NextRequest, NextResponse } from 'next/server';

import { AdminApiError } from '@/lib/api/AdminApiError';
import { requireAuth } from '@/lib/auth/session';
import { restorePublishedVersion } from '@/lib/storefront-theme/versions.db';

import { badRequest, resolveStoreId, unauthorized } from '../../../auth';

export const dynamic = 'force-dynamic';

/**
 * Restore one version into the draft.
 * @param request - Incoming request
 * @param context - Route params carrying the version id
 * @returns The restored draft content; 404 for a version that is not this store's
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  let storeId: string | null;
  try {
    storeId = resolveStoreId(await requireAuth(request));
  } catch {
    return unauthorized();
  }
  if (!storeId) return badRequest('This account is not linked to a store.');

  const { id } = await context.params;
  try {
    const content = await restorePublishedVersion(storeId, id);
    if (!content) {
      return NextResponse.json({ success: false, error: 'Version not found.' }, { status: 404 });
    }
    return NextResponse.json({
      success: true,
      message: 'This version is now your draft. Your live shop has not changed.',
      data: { content },
    });
  } catch (error) {
    if (error instanceof AdminApiError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Failed to restore a published version:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to restore this version. Your draft was not changed.' },
      { status: 500 },
    );
  }
}
