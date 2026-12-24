import { NextRequest, NextResponse } from 'next/server';

import { AdminApiError } from '@/lib/api/adminError';
import { consumeRateLimit } from '@/lib/auth/rate-limit';
import { requireAuth } from '@/lib/auth/session';
import { renderStoreCard } from '@/lib/social-preview/render';
import { assertSocialPreviewSavable } from '@/lib/social-preview/save';
import { validateSocialPreview } from '@/lib/social-preview/validate';

import { socialPreviewErrorResponse } from '../_respond';

/** Enough to redraw on every pause in typing. Each draw costs real CPU. */
const RENDERS_PER_MINUTE = 60;

/**
 * POST /api/admin/social-preview/render
 *
 * Draw the card for settings that have not been saved. Writes nothing.
 *
 * @param request - Requires an authenticated admin session. Body: the whole settings object.
 * @returns The image, or the 422 that saving these settings would give.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    if (!storeId) throw new AdminApiError('Store not found', 404);
    const settings = validateSocialPreview(await request.json().catch(() => null));

    const limit = await consumeRateLimit(`social-preview-render:${storeId}`, RENDERS_PER_MINUTE, 60);
    if (!limit.ok) {
      throw new AdminApiError(
        `The preview is updating too often. Try again in ${limit.retryAfterSeconds} seconds.`,
        429
      );
    }

    await assertSocialPreviewSavable(storeId, settings);
    const card = await renderStoreCard(storeId, { settings });
    if (!card) throw new AdminApiError('Store not found', 404);

    return new NextResponse(new Uint8Array(card.bytes), {
      headers: { 'Content-Type': card.contentType, 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return socialPreviewErrorResponse(error, 'social-preview.render');
  }
}
