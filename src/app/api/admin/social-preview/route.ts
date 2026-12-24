/** The settings behind the card shown when a store's link is shared. */

import { NextRequest, NextResponse } from 'next/server';

import { AdminApiError } from '@/lib/api/adminError';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { publicStoreSql } from '@/lib/database/public-store';
import { renderableImageUrl } from '@/lib/images/renderable';
import { storefrontUrl } from '@/lib/seo/siteUrl';
import { saveSocialPreviewSettings } from '@/lib/social-preview/save';
import { SOCIAL_PREVIEW_KEY, parseSocialPreviewSettings } from '@/lib/social-preview/settings';
import { validateSocialPreview } from '@/lib/social-preview/validate';
import { getThemeForRender } from '@/lib/storefront-theme/db';

import { socialPreviewErrorResponse } from './_respond';

/** Most products offered to the picker. */
const PICKER_LIMIT = 60;

interface StoreRow extends Record<string, unknown> {
  store_name: string;
  store_slug: string;
  store_description: string | null;
  hero_title: string | null;
  logo_url: string | null;
  meta_title: string | null;
  meta_description: string | null;
  is_public: boolean;
  hero_image_url: string | null;
  social_preview: string | null;
  published_products: number;
}

interface ProductRow extends Record<string, unknown> {
  id: string;
  name: string;
  featured_image_url: string | null;
  gallery_images: string[] | null;
}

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

    const [store, products, heroImage] = await Promise.all([
      readStore(storeId),
      readPickerProducts(storeId),
      readThemeHeroImage(storeId),
    ]);
    if (!store) throw new AdminApiError('Store not found', 404);

    return NextResponse.json({
      success: true,
      settings: parseSocialPreviewSettings(store.social_preview),
      defaults: {
        headline: store.store_name,
        tagline: firstText(store.hero_title, store.store_description),
        image: renderableImageUrl(store.hero_image_url) ?? heroImage,
        logo: renderableImageUrl(store.logo_url) ?? '',
        shareTitle: firstText(store.meta_title, store.store_name),
        shareDescription: firstText(
          store.meta_description,
          store.store_description,
          `Shop ${store.store_name}.`
        ),
      },
      store: {
        name: store.store_name,
        slug: store.store_slug,
        url: storefrontUrl(store.store_slug),
        isPublic: store.is_public,
      },
      products,
      publishedProducts: store.published_products,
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
 * The first of these with something in it.
 *
 * @param values - Candidates, best first.
 * @returns It, trimmed, or the empty string.
 */
function firstText(...values: (string | null)[]): string {
  return values.map((value) => value?.trim()).find(Boolean) ?? '';
}

/**
 * The store's own row, its link preview settings and its hero photograph.
 *
 * @param storeId - The tenant.
 * @returns The row, or undefined when there is no such store.
 */
async function readStore(storeId: string): Promise<StoreRow | undefined> {
  const { rows } = await db.query<StoreRow>(
    `SELECT s.store_name, s.store_slug, s.store_description, s.hero_title, s.logo_url,
            s.meta_title, s.meta_description, ${publicStoreSql('s')} AS is_public,
            (SELECT c.config_value FROM store_config c
              WHERE c.store_id = s.id AND c.config_key = 'hero_image_url' AND c.is_public) AS hero_image_url,
            (SELECT c.config_value FROM store_config c
              WHERE c.store_id = s.id AND c.config_key = $2) AS social_preview,
            (SELECT count(*)::int FROM products p
              WHERE p.store_id = s.id AND p.is_active) AS published_products
       FROM stores s
      WHERE s.id = $1`,
    [storeId, SOCIAL_PREVIEW_KEY]
  );
  return rows[0];
}

/**
 * Published products with a picture: featured first, then newest.
 *
 * @param storeId - The tenant.
 * @returns At most {@link PICKER_LIMIT}.
 */
async function readPickerProducts(
  storeId: string
): Promise<{ id: string; name: string; imageUrl: string }[]> {
  const { rows } = await db.query<ProductRow>(
    `SELECT id, COALESCE(NULLIF(override_name, ''), name) AS name, featured_image_url, gallery_images
       FROM products
      WHERE store_id = $1 AND is_active
        AND (featured_image_url <> '' OR cardinality(gallery_images) > 0)
      ORDER BY is_featured DESC NULLS LAST, created_at DESC, id
      LIMIT $2`,
    [storeId, PICKER_LIMIT]
  );
  return rows.flatMap(({ id, name, featured_image_url, gallery_images }) => {
    const imageUrl = [featured_image_url, ...(gallery_images ?? [])].map(renderableImageUrl).find(Boolean);
    return imageUrl ? [{ id, name, imageUrl }] : [];
  });
}

/**
 * The picture in the live home page's hero.
 *
 * @param storeId - The tenant.
 * @returns Its address, or the empty string.
 */
async function readThemeHeroImage(storeId: string): Promise<string> {
  const theme = await getThemeForRender(storeId, false);
  const hero = theme?.sections.find((section) => section.type === 'hero' && section.enabled);
  return renderableImageUrl(hero?.settings.image) ?? '';
}
