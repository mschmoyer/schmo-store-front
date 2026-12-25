import type { Metadata } from 'next';

import { storefrontUrl } from '@/lib/seo/siteUrl';
import { shareDefaults, type ShareContext } from '@/lib/social-preview/content';
import { storeShareTags } from '@/lib/social-preview/metadata';
import { ICON_SIZES, shopIcons, shopTitle } from '@/lib/storefront-theme';

/**
 * What a shop's pages say about themselves to a browser, a phone and a search engine.
 *
 * The root layout describes RebelShops, and Next hands every field down until something replaces it.
 * So this names each one that would otherwise reach a merchant's shop: our icon, our title and
 * picture on a shared link, our keywords and our name as publisher. A field added to
 * `LandingPageMeta` has to be answered here too.
 *
 * @param share - The shop, its published theme and its link preview settings
 * @returns Metadata for the shop's layout. Pages replace the title, the canonical address and, where
 *   they have their own words or picture, the share tags
 */
export function shopMetadata(share: ShareContext): Metadata {
  const { store, theme } = share;
  const icons = shopIcons(theme, store.storeName);
  const square = (size: number): string => `${size}x${size}`;

  return {
    title: {
      default: shopTitle(theme, store.metaTitle || store.storeName),
      template: `%s · ${store.storeName}`,
    },
    description: shareDefaults(share).shareDescription,
    keywords: null,
    authors: null,
    creator: null,
    publisher: null,
    /*
     * Also set by every page beneath. Without it each one inherited the root layout's canonical, the
     * platform's homepage, and told Google it was a duplicate of rebelshops.com.
     */
    alternates: { canonical: storefrontUrl(store.storeSlug) },
    ...storeShareTags(share),
    icons: {
      icon: [
        { url: icons.tab, sizes: square(ICON_SIZES.tab) },
        { url: icons.android, sizes: square(ICON_SIZES.android) },
      ],
      apple: [{ url: icons.home, sizes: square(ICON_SIZES.home) }],
    },
    other: {
      'apple-mobile-web-app-title': store.storeName,
      'theme-color': theme.brand.surface,
      'msapplication-TileColor': theme.brand.color,
    },
  };
}
