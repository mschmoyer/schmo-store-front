import type { Metadata } from 'next';

import { getBlogPost } from '@/app/store/_lib/queries';
import { absoluteUrl } from '@/lib/seo/siteUrl';
import { sharedPost } from '@/lib/social-preview/content';
import { getPublicShare } from '@/lib/social-preview/load';
import { itemShareTags } from '@/lib/social-preview/metadata';

/**
 * One post. Exists for its metadata, as the page is a client component.
 *
 * @param props.children - The page.
 * @returns The page, unchanged.
 */
export default function StoreBlogPostLayout({ children }: { children: React.ReactNode }) {
  return children;
}

/**
 * Tags for a post, in the merchant's own words.
 *
 * @param props.params - The store's slug and the post's.
 * @returns The post's metadata.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ storeSlug: string; slug: string }>;
}): Promise<Metadata> {
  const { storeSlug, slug } = await params;
  const share = await getPublicShare(storeSlug);
  const post = share && (await getBlogPost(share.store.id, slug));
  if (!post) return { title: 'Post not found', robots: { index: false, follow: false } };

  const path = `/blog/${storeSlug}/${post.slug}`;
  const description = post.metaDescription || post.excerpt;
  return {
    title: post.metaTitle || post.title,
    ...(description ? { description } : {}),
    alternates: { canonical: absoluteUrl(path) },
    ...itemShareTags(share, sharedPost(post), { path, description }),
  };
}
