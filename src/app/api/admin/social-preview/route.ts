/** The settings behind the card shown when a store's link is shared. */

import { NextRequest, NextResponse } from 'next/server';

import { getShareProducts, getStoreById } from '@/app/store/_lib/queries';
import { getStorefrontTheme } from '@/app/store/_lib/theme';
import { AdminApiError } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { publicStoreSql } from '@/lib/database/public-store';
import { storefrontUrl } from '@/lib/seo/siteUrl';
import { shareDefaults } from '@/lib/social-preview/content';
import { readSocialPreviewSettings } from '@/lib/social-preview/load';
import { saveSocialPreviewSettings } from '@/lib/social-preview/save';
import { validateSocialPreview } from '@/lib/social-preview/validate';

import { socialPreviewErrorResponse } from './_respond';

/** Most products offered to the picker. */
const PICKER_LIMIT = 60;

/**
 * GET /api/admin/social-preview
 *
 * The stored settings, what the card uses wherever one is empty, and products to choose from.
 *
 * @param request - Requires an authenticated admin session.
 * @returns Everything the settings page needs.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    if (!storeId) throw new AdminApiError('Store not found', 404);

    const store = await getStoreById(storeId);
    if (!store) throw new AdminApiError('Store not found', 404);

    const [{ theme, sections }, settings, standing, products] = await Promise.all([
      getStorefrontTheme(store),
      readSocialPreviewSettings(storeId),
      readStanding(storeId),
      // The card's own query, so nothing can be picked here that the card would then leave out.
      getShareProducts(storeId, [], PICKER_LIMIT),
    ]);

    return NextResponse.json({
      success: true,
      settings,
      defaults: shareDefaults({ store, theme, sections }),
      store: {
        name: store.storeName,
        slug: store.storeSlug,
        url: storefrontUrl(store.storeSlug),
        isPublic: standing.is_public,
      },
      products,
      publishedProducts: standing.published_products,
    });
  } catch (error) {
    return socialPreviewErrorResponse(error, 'social-preview.read');
  }
}

/**
 * PUT /api/admin/social-preview
 *
 * Replace the settings.
 *
 * @param request - Requires an authenticated admin session. Body: the whole settings object.
 * @returns What was stored, or a 422 naming each setting that needs fixing.
 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId } = await requireAuth(request);
    if (!storeId) throw new AdminApiError('Store not found', 404);

    const settings = validateSocialPreview(await request.json().catch(() => null));
    return NextResponse.json({
      success: true,
      settings: await saveSocialPreviewSettings(storeId, settings),
    });
  } catch (error) {
    return socialPreviewErrorResponse(error, 'social-preview.save');
  }
}

/**
 * Whether shoppers can open the store, and how much is in it.
 *
 * @param storeId - The tenant.
 * @returns Both, as columns.
 */
async function readStanding(
  storeId: string
): Promise<{ is_public: boolean; published_products: number }> {
  const { rows } = await db.query<{ is_public: boolean; published_products: number }>(
    `SELECT ${publicStoreSql('s')} AS is_public,
            (SELECT count(*)::int FROM products p
              WHERE p.store_id = s.id AND p.is_active) AS published_products
       FROM stores s
      WHERE s.id = $1`,
    [storeId]
  );
  return rows[0];
}
