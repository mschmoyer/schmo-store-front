import { NextRequest, NextResponse } from 'next/server';

import { AdminApiError, adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { pageDraftSchema } from '@/lib/catalog/page-import/draft-schema';
import { createDraftFromPage } from '@/lib/catalog/page-import/draft.db';
import { VariantSaveConflict } from '@/lib/catalog/variants.db';

export const maxDuration = 30;

/**
 * POST /api/admin/products/from-page
 *
 * Save a reviewed page as a draft product. It is always a draft: the body has no way to say otherwise,
 * and publishing happens on the product page, where a price is required.
 *
 * @param request - Requires an authenticated admin session; body per `pageDraftSchema`.
 * @returns The new product's id and name, or what to fix.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId, userId } = await requireAuth(request);
    if (!storeId) throw new AdminApiError('Store not found', 404);
    const body = pageDraftSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AdminApiError(body.error.issues[0].message, 400);

    const product = await createDraftFromPage(storeId, userId, body.data);
    return NextResponse.json({ success: true, data: { product } }, { status: 201 });
  } catch (error) {
    if (error instanceof VariantSaveConflict) {
      return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: 409 });
    }
    return adminErrorResponse(error, 'products.from-page.create');
  }
}
