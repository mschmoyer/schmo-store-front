import { cache } from 'react';

import { getShareProducts, getStoreBySlug } from '@/app/store/_lib/queries';
import { getStorefrontTheme } from '@/app/store/_lib/theme';
import type { StoreRecord } from '@/app/store/_lib/types';
import { db } from '@/lib/database/connection';

import { sharePhoto, type ShareContext } from './content';
import {
  parseSocialPreviewSettings,
  SOCIAL_MAX_PRODUCTS,
  SOCIAL_PREVIEW_KEY,
  type SocialPreviewSettings,
} from './settings';

/**
 * Read a store's link preview settings.
 *
 * @param storeId - The store.
 * @returns Its settings, or the defaults when it has none.
 */
export async function readSocialPreviewSettings(storeId: string): Promise<SocialPreviewSettings> {
  const result = await db.query<{ config_value: string | null }>(
    'SELECT config_value FROM store_config WHERE store_id = $1 AND config_key = $2',
    [storeId, SOCIAL_PREVIEW_KEY],
  );
  return parseSocialPreviewSettings(result.rows[0]?.config_value);
}

/**
 * Gather what a store's card is made from.
 *
 * Products are not read for a card that cannot show them: this runs for the tags on every storefront page.
 *
 * @param store - The store.
 * @param override - Settings to use in place of the saved ones, for the editor's preview.
 * @returns The context.
 */
export async function loadShareContext(
  store: StoreRecord,
  override?: SocialPreviewSettings,
): Promise<ShareContext> {
  const [{ theme, sections }, settings] = await Promise.all([
    getStorefrontTheme(store),
    override ?? readSocialPreviewSettings(store.id),
  ]);

  const context = { store, theme, sections, settings };
  const { layout } = settings;
  const noProducts = layout === 'poster' || (layout === 'photo' && sharePhoto(context));
  // As with the photograph, picks count only for the layout they were made for.
  const picks = layout === 'products' ? settings.productIds : [];
  const products = noProducts ? [] : await getShareProducts(store.id, picks, SOCIAL_MAX_PRODUCTS);

  return { ...context, products };
}

/**
 * What a published store's link needs, by slug.
 *
 * Once per request: the layout's tags and the page's both ask, and each would otherwise read the store,
 * the theme and the settings again.
 */
export const getPublicShare = cache(async (slug: string): Promise<ShareContext | null> => {
  const lookup = await getStoreBySlug(slug);
  return lookup.ok ? loadShareContext(lookup.store) : null;
});
