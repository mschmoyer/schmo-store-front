import type { Metadata } from 'next';

import { getStoreBySlug } from '@/app/store/_lib/queries';
import blogService from '@/lib/blog';
import { absoluteUrl } from '@/lib/seo/siteUrl';

interface PostLayoutProps {
  children: React.ReactNode;
  params: Promise<{ storeSlug: string; slug: string }>;
}

/**
 * Title a post after itself. The icon and the shop's name come from the blog's layout.
 *
 * @param props.params - The route's store and post slugs
 * @returns Metadata for one published post
 */
export async function generateMetadata({ params }: PostLayoutProps): Promise<Metadata> {
  const { storeSlug, slug } = await params;
  const lookup = await getStoreBySlug(storeSlug);
  const post = lookup.ok ? await blogService.getBlogPost(lookup.store.id, slug) : null;
  if (!lookup.ok || !post || post.status !== 'published') {
    return { title: 'Post not found', robots: { index: false, follow: false } };
  }

  const url = absoluteUrl(`/blog/${lookup.store.storeSlug}/${post.slug}`);
  const description = post.meta_description || post.excerpt || undefined;

  return {
    title: post.meta_title || post.title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title: post.title,
      description,
      type: 'article',
      siteName: lookup.store.storeName,
      url,
      ...(post.featured_image ? { images: [absoluteUrl(post.featured_image)] } : {}),
    },
  };
}

/**
 * One post's layout. It only carries metadata.
 *
 * @param props.children - The page being rendered
 * @returns The page
 */
export default function PostLayout({ children }: PostLayoutProps) {
  return children;
}
