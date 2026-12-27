/** `GET /api/mobile/products/[id]` — one product and the stock of each of its variants. */

import { NextRequest, NextResponse } from 'next/server';
import { adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { getMobileProduct } from '@/lib/mobile/overview';

export const dynamic = 'force-dynamic';

/**
 * Read a product.
 *
 * @param request - The incoming request; its store scopes the query.
 * @param context - Route params carrying the product id.
 * @returns The product, or a 404.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    const product = storeId ? await getMobileProduct(storeId, (await params).id) : null;
    if (!product) return NextResponse.json({ success: false, error: 'Product not found' }, { status: 404 });
    return NextResponse.json({ success: true, data: product });
  } catch (error) {
    return adminErrorResponse(error, 'mobile.products.get');
  }
}
