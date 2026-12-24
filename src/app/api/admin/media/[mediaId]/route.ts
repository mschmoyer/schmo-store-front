/**
 * One uploaded image: describe it, or remove it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { adminErrorResponse, AdminApiError } from '@/lib/api/adminError';
import { deleteMedia, setAltText } from '@/lib/media/store';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * PATCH /api/admin/media/[mediaId]
 *
 * Set the image's alt text, which follows the image rather than the product using it.
 *
 * @param request - The incoming request, with `{ alt_text }`.
 * @param context - Route parameters.
 * @returns The updated image.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ mediaId: string }> }
) {
  try {
    const user = await requireAuth(request);
    if (!user.storeId) throw new AdminApiError('Store not found', 404);

    const { mediaId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const altText = typeof body.alt_text === 'string' ? body.alt_text.trim() : null;

    const media = await setAltText(user.storeId, mediaId, altText || null);
    if (!media) throw new AdminApiError('Image not found', 404);

    return NextResponse.json({ success: true, media });
  } catch (error) {
    return adminErrorResponse(error, 'PATCH /api/admin/media/[mediaId]');
  }
}

/**
 * DELETE /api/admin/media/[mediaId]
 *
 * Delete the image, unless a product, blog post, page, theme, order or anything else still uses it.
 *
 * @param request - The incoming request.
 * @param context - Route parameters.
 * @returns 200 when deleted, 404 when there is no such image, 409 when it is in use.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ mediaId: string }> }
) {
  try {
    const user = await requireAuth(request);
    if (!user.storeId) throw new AdminApiError('Store not found', 404);

    const { mediaId } = await context.params;
    if (!UUID.test(mediaId) || !(await deleteMedia(user.storeId, mediaId))) {
      throw new AdminApiError('Image not found', 404);
    }

    return NextResponse.json({ success: true, message: 'Image deleted.' });
  } catch (error) {
    return adminErrorResponse(error, 'DELETE /api/admin/media/[mediaId]');
  }
}
