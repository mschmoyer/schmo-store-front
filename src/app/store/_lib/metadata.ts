import type { Metadata } from 'next';

import { storefrontUrl } from '@/lib/seo/siteUrl';
import { ICON_SIZES, shopIcons, shopTitle, type ResolvedTheme } from '@/lib/storefront-theme';

import type { StoreRecord } from './types';

/**
 * What a shop's pages say about themselves to a browser, a phone and a search engine.
 *
 * The root layout describes RebelShops, and Next hands every field down until something replaces it.
 * So this names each one that would otherwise reach a merchant's shop: our icon, our title and
 * picture on a shared link, our keywords and our name as publisher. A field added to
 * `LandingPageMeta` has to be answered here too.
 *
 * @param store - The shop
 * @param theme - Its published theme
 * @returns Metadata for the shop's layout. Pages replace the title and the canonical address
 */
export function shopMetadata(store: StoreRecord, theme: ResolvedTheme): Metadata {
  const title = shopTitle(theme, store.metaTitle || store.storeName);
  const description = store.metaDescription || store.storeDescription || `Shop ${store.storeName}.`;
  const icons = shopIcons(theme, store.storeName);
  const canonical = storefrontUrl(store.storeSlug);
  const square = (size: number): string => `${size}x${size}`;

  return {
    title: { default: title, template: `%s · ${store.storeName}` },
    description,
    keywords: null,
    authors: null,
    creator: null,
    publisher: null,
    /*
     * Also set by every page beneath. Without it each one inherited the root layout's canonical, the
     * platform's homepage, and told Google it was a duplicate of rebelshops.com.
     */
    alternates: { canonical },
    openGraph: {
      title,
      description,
      type: 'website',
      siteName: store.storeName,
      url: canonical,
    },
    // Null rather than absent: Next then fills the card in from each page's own `openGraph`.
    twitter: null,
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
