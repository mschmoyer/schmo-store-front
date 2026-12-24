import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { AdminApiError, adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { toLine } from '@/lib/catalog/page-import/text';
import { PLATFORM_REQUEST_BYTES } from '@/lib/media/limits';
import { storeMedia } from '@/lib/media/store';
import { fetchPublic, PublicFetchError } from '@/lib/net/public-fetch';

import { limitPageImport } from '../_limit';

export const maxDuration = 30;

const IMAGE_TIMEOUT_MS = 20_000;

const bodySchema = z.object({ url: z.string().trim().min(1).max(2_048) }).strict();

/**
 * POST /api/admin/products/from-page/image
 *
 * Copy one image into the store's library, one per request so that a slow one cannot use up the time
 * the others need. It goes through the same checks as an upload: the format is read from the bytes,
 * SVG is refused, and large ones are compressed. An image that ends up on no product is swept away
 * like any abandoned upload.
 *
 * @param request - Requires an authenticated admin session. Body: `url`.
 * @returns The stored image's id and URL. `code: 'SITE_REFUSED'` means the host said no, and the caller
 *   should not ask it for more.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId, userId } = await requireAuth(request);
    if (!storeId) throw new AdminApiError('Store not found', 404);
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AdminApiError('Send the address of one image.', 400);

    await limitPageImport(storeId, 'image');
    const image = await fetchPublic(body.data.url, {
      // Only what `storeMedia` keeps. A server that negotiates would otherwise send AVIF.
      accept: 'image/webp,image/png,image/jpeg,image/gif',
      maxBytes: PLATFORM_REQUEST_BYTES,
      timeoutMs: IMAGE_TIMEOUT_MS,
      acceptType: (type) => type.startsWith('image/') || ['', 'application/octet-stream', 'binary/octet-stream'].includes(type),
    });
    const file = new File([new Uint8Array(image.body)], fileName(image.url), { type: 'application/octet-stream' });
    const { media } = await storeMedia(storeId, file, userId);
    return NextResponse.json({ success: true, data: { id: media.id, url: media.url } }, { status: 201 });
  } catch (error) {
    if (error instanceof PublicFetchError && error.reason === 'refused') {
      return NextResponse.json(
        { success: false, error: 'That site does not let us copy its images.', code: 'SITE_REFUSED' },
        { status: error.status }
      );
    }
    return adminErrorResponse(error, 'products.from-page.image');
  }
}

/**
 * A readable name for the media library, from the end of the image's address.
 *
 * @param url - Where the image was.
 * @returns The name, or an empty string.
 */
function fileName(url: URL): string {
  const last = url.pathname.split('/').at(-1) ?? '';
  try {
    return toLine(decodeURIComponent(last), 120);
  } catch {
    return toLine(last, 120);
  }
}
