import { NextRequest, NextResponse } from 'next/server';

import { adminErrorResponse } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { saveVariantsSchema } from '@/lib/catalog/variant-schema';
import {
  VariantSaveConflict,
  readProductVariants,
  saveProductVariants,
} from '@/lib/catalog/variants.db';

type Context = { params: Promise<{ productId: string }> };

const NOT_FOUND = { success: false, error: 'Product not found' } as const;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Saving 2,048 variants is a few seconds of database work, not a few hundred milliseconds. */
export const maxDuration = 60;

/**
 * GET /api/admin/products/[productId]/variants
 *
 * @param request - Requires an authenticated admin session.
 * @param context - Route params carrying the product id.
 * @returns The product's options and variants, with the version to send back when saving.
 */
export async function GET(request: NextRequest, { params }: Context): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    const { productId } = await params;
    const data =
      storeId && UUID.test(productId) ? await readProductVariants(storeId, productId) : null;
    return data
      ? NextResponse.json({ success: true, data })
      : NextResponse.json(NOT_FOUND, { status: 404 });
  } catch (error) {
    return adminErrorResponse(error, 'admin/products/variants');
  }
}

/**
 * PUT /api/admin/products/[productId]/variants
 *
 * Replace the product's options and variants. Nothing is written when anything is refused.
 *
 * @param request - Requires an authenticated admin session; body per `saveVariantsSchema`.
 * @param context - Route params carrying the product id.
 * @returns What is stored now; 400 with `issues` pointing at rows; or 409 with a `code` the editor acts on.
 */
export async function PUT(request: NextRequest, { params }: Context): Promise<NextResponse> {
  try {
    const { storeId, userId } = await requireAuth(request);
    const { productId } = await params;
    if (!storeId || !UUID.test(productId)) return NextResponse.json(NOT_FOUND, { status: 404 });

    const parsed = saveVariantsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 50).map(({ path, message }) => ({ path, message }));
      return NextResponse.json(
        { success: false, error: issues[0]?.message ?? 'Check the variants', issues },
        { status: 400 }
      );
    }

    const data = await saveProductVariants(storeId, productId, parsed.data, userId);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    if (error instanceof VariantSaveConflict) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code, removed: error.removed },
        { status: 409 }
      );
    }
    return adminErrorResponse(error, 'admin/products/variants');
  }
}
