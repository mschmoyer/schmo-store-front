import type { Metadata } from 'next';
import { connection } from 'next/server';

import { shopMetadata } from '@/app/store/_lib/metadata';
import { getStoreBySlug } from '@/app/store/_lib/queries';
import { getStorefrontTheme } from '@/app/store/_lib/theme';
import { absoluteUrl } from '@/lib/seo/siteUrl';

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
  const lookup = await getStoreBySlug(storeSlug);
  if (!lookup.ok) return { title: 'Blog unavailable', robots: { index: false, follow: false } };

  const { store } = lookup;
  const { theme } = await getStorefrontTheme(store);
  const shop = shopMetadata(store, theme);
  const url = absoluteUrl(`/blog/${store.storeSlug}`);
  const title = `Blog · ${store.storeName}`;

  return {
    ...shop,
    title: { default: title, template: `%s · ${store.storeName}` },
    alternates: { canonical: url },
    openGraph: { ...shop.openGraph, title, url },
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
