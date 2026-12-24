import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { AdminApiError, adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { decodePage, readProductPage } from '@/lib/catalog/page-import/read-page';
import type { PagePreview, ProductPage } from '@/lib/catalog/page-import/types';
import { db } from '@/lib/database/connection';
import { fetchPublic } from '@/lib/net/public-fetch';

import { limitPageImport } from '../_limit';

export const maxDuration = 30;

/** Product pages carry a lot of inline script. The largest measured while building this was 1.2 MB. */
const MAX_PAGE_BYTES = 5_000_000;
const PAGE_TIMEOUT_MS = 15_000;

const bodySchema = z
  .object({ url: z.string().trim().min(1, 'Paste a link to a product page').max(2_048, 'That link is too long') })
  .strict();

/**
 * POST /api/admin/products/from-page/preview
 *
 * Read a product page and return what it says. Writes nothing.
 *
 * @param request - Requires an authenticated admin session. Body: `url`.
 * @returns A {@link PagePreview}, or a 422 saying why the page could not be read.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    if (!storeId) throw new AdminApiError('Store not found', 404);
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AdminApiError(body.error.issues[0].message, 400);

    await limitPageImport(storeId, 'preview');
    const page = await readPage(body.data.url);
    const data: PagePreview = { page, ...(await knownToStore(storeId, page)) };
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return adminErrorResponse(error, 'products.from-page.preview');
  }
}

/**
 * Fetch a page and read it.
 *
 * @param url - The page's address. Untrusted.
 * @returns The product it describes.
 */
async function readPage(url: string): Promise<ProductPage> {
  const response = await fetchPublic(url, {
    accept: 'text/html,application/xhtml+xml',
    maxBytes: MAX_PAGE_BYTES,
    timeoutMs: PAGE_TIMEOUT_MS,
    acceptType: (type) => type === 'text/html' || type === 'application/xhtml+xml',
  });
  return readProductPage(decodePage(response.body, response.contentType), response.url);
}

/**
 * What this store already has that matters to the review.
 *
 * @param storeId - The tenant.
 * @param page - The page.
 * @returns The store's currency, and a product with the same SKU or barcode.
 */
async function knownToStore(
  storeId: string,
  page: ProductPage
): Promise<Pick<PagePreview, 'storeCurrency' | 'existing'>> {
  const present = (values: (string | null)[]): string[] => values.filter((value): value is string => !!value);
  const [store, existing] = await Promise.all([
    db.query<{ currency: string | null }>('SELECT currency FROM stores WHERE id = $1', [storeId]),
    db.query<{ id: string; name: string }>(
      `SELECT p.id, p.name
         FROM product_variants v JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
        WHERE v.store_id = $1 AND (lower(v.sku) = ANY($2::text[]) OR v.barcode = ANY($3::text[]))
        ORDER BY p.created_at LIMIT 1`,
      [
        storeId,
        present([page.sku, ...page.variants.map((variant) => variant.sku)]).map((sku) => sku.toLowerCase()),
        present([page.barcode, ...page.variants.map((variant) => variant.barcode)]),
      ]
    ),
  ]);
  return { storeCurrency: store.rows[0]?.currency || 'USD', existing: existing.rows[0] ?? null };
}
