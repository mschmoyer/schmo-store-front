import type { Metadata } from 'next';

import { absoluteUrl } from '@/lib/seo/siteUrl';
import { getPublicShare } from '@/lib/social-preview/load';
import { storeShareTags } from '@/lib/social-preview/metadata';

/**
 * A store's journal. The pages are client components, which cannot export metadata, so it lives here.
 *
 * @param props.children - The page.
 * @returns The page, unchanged.
 */
export default function StoreBlogLayout({ children }: { children: React.ReactNode }) {
  return children;
}

/**
 * Tags for a store's journal.
 *
 * Without these, every merchant's journal was titled, described and shared as an advertisement for the
 * platform, and named the platform's home page as the original it was a copy of.
 *
 * @param props.params - The route's store slug.
 * @returns Metadata inherited by the store's posts.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ storeSlug: string }>;
}): Promise<Metadata> {
  const { storeSlug } = await params;
  const share = await getPublicShare(storeSlug);
  if (!share) {
    return {
      title: 'Journal unavailable',
      description: null,
      openGraph: null,
      twitter: null,
      robots: { index: false, follow: false },
    };
  }

  const { storeName } = share.store;
  const title = `Journal · ${storeName}`;
  const description = `Articles from ${storeName}.`;
  const url = absoluteUrl(`/blog/${storeSlug}`);
  return {
    title: { default: title, template: `%s · ${storeName}` },
    description,
    alternates: { canonical: url },
    ...storeShareTags(share, { title, description, url }),
  };
}
