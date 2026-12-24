import type { Metadata } from 'next';
import { connection } from 'next/server';

import { shopMetadata } from '@/app/store/_lib/metadata';
import { absoluteUrl } from '@/lib/seo/siteUrl';
import { getPublicShare } from '@/lib/social-preview/load';
import { storeShareTags } from '@/lib/social-preview/metadata';

interface BlogLayoutProps {
  children: React.ReactNode;
  params: Promise<{ storeSlug: string }>;
}

/**
 * Name a shop's blog after the shop.
 *
 * The pages below run in the browser and cannot export metadata, so until this layout existed every
 * merchant's blog carried RebelShops' title, icon and canonical address.
 *
 * @param props.params - The route's store slug
 * @returns Metadata for the shop's blog
 */
export async function generateMetadata({ params }: BlogLayoutProps): Promise<Metadata> {
  const { storeSlug } = await params;
  const share = await getPublicShare(storeSlug);
  if (!share) {
    // Cleared, not left out: what is left out is inherited, and that is our own advertisement.
    return {
      title: 'Blog unavailable',
      description: null,
      openGraph: null,
      twitter: null,
      robots: { index: false, follow: false },
    };
  }

  const { storeName } = share.store;
  const url = absoluteUrl(`/blog/${share.store.storeSlug}`);
  const title = `Blog · ${storeName}`;

  return {
    ...shopMetadata(share),
    title: { default: title, template: `%s · ${storeName}` },
    alternates: { canonical: url },
    ...storeShareTags(share, { title, url }),
  };
}

/**
 * The shop blog's layout. It only carries metadata.
 *
 * @param props.children - The page being rendered
 * @returns The page
 */
export default async function BlogLayout({ children }: BlogLayoutProps) {
  // Render per request. Otherwise the first visit's title would be cached for good.
  await connection();
  return children;
}
