import type { Metadata } from 'next';

import { absoluteUrl, storefrontUrl } from '@/lib/seo/siteUrl';

import {
  cardVersion,
  itemCardContent,
  shareLine,
  storeCardContent,
  storeShareText,
  type CardContent,
  type ShareContext,
  type SharedItem,
} from './content';
import { SOCIAL_CARD, SOCIAL_LIMITS } from './settings';

/** What a page is, for the tags that apps read when its link is shared. */
interface PageShare {
  title: string;
  description: string;
  /** The page's canonical address. */
  url: string;
}

/**
 * The tags for one page.
 *
 * Both sets every time. Next replaces `openGraph` and `twitter` whole and inherits whichever is missing,
 * so a page that set only `openGraph` was shared on X under the platform's own marketing title and image.
 *
 * @param storeName - Shown as the site.
 * @param page - The page.
 * @param image - The card's address and its description.
 * @returns Metadata to spread into a page's own.
 */
function shareTags(
  storeName: string,
  { title, description, url }: PageShare,
  image: { path: string; content: CardContent; alt: string },
): Pick<Metadata, 'openGraph' | 'twitter'> {
  const card = {
    url: absoluteUrl(`${image.path}?v=${cardVersion(image.content)}`),
    ...SOCIAL_CARD,
    alt: image.alt,
  };
  return {
    openGraph: {
      type: 'website',
      siteName: storeName,
      locale: 'en_US',
      title,
      description,
      url,
      images: [{ ...card, type: 'image/jpeg' }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [card] },
  };
}

/**
 * Tags for a store's home page, or for any page of it with no picture of its own.
 *
 * @param context - The store.
 * @param page - What differs from the home page. Its words are the defaults.
 * @returns Metadata to spread into the page's own.
 */
export function storeShareTags(
  context: ShareContext,
  page: Partial<PageShare> = {},
): Pick<Metadata, 'openGraph' | 'twitter'> {
  const { store } = context;
  const text = storeShareText(context);
  return shareTags(
    store.storeName,
    {
      title: page.title || text.title,
      description: page.description || text.description,
      url: page.url || storefrontUrl(store.storeSlug),
    },
    {
      path: `/store/${store.storeSlug}/social-image`,
      content: storeCardContent(context),
      alt: store.storeName,
    },
  );
}

/**
 * Tags for a page about one thing, with that thing's own card.
 *
 * @param context - The store.
 * @param item - What the page is about.
 * @param page - The page's path, and longer words for the text beside the card if it has them.
 * @returns Metadata to spread into the page's own.
 */
export function itemShareTags(
  context: ShareContext,
  item: SharedItem,
  page: { path: string; description?: string | null },
): Pick<Metadata, 'openGraph' | 'twitter'> {
  return shareTags(
    context.store.storeName,
    {
      title: item.name,
      description:
        shareLine(page.description || item.summary, SOCIAL_LIMITS.shareDescription) ||
        storeShareText(context).description,
      url: absoluteUrl(page.path),
    },
    { path: `${page.path}/social-image`, content: itemCardContent(context, item), alt: item.name },
  );
}
