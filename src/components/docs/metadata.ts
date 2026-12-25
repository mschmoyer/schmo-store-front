/** Titles and share cards for the docs. */

import type { Metadata } from 'next';
import { generateLandingPageMeta } from '@/components/seo/LandingPageMeta';
import { absoluteUrl } from '@/lib/seo/siteUrl';
import { requireDocs } from './access';
import { docsPage, type DocsSlug } from './pages';

/**
 * Describe one docs page.
 *
 * Checks access itself: a 404 whose title says "Run your store from Claude" would give the feature away.
 *
 * @param slug - Which page.
 * @returns Its metadata, with a link to the Markdown version.
 */
export async function docsMetadata(slug: DocsSlug): Promise<Metadata> {
  await requireDocs();
  const { title, lede } = docsPage(slug);
  const canonicalUrl = absoluteUrl(`/docs/${slug}`);
  const base = generateLandingPageMeta({ title: `${title} | RebelShops docs`, description: lede, canonicalUrl });
  return {
    ...base,
    keywords: undefined,
    alternates: { canonical: canonicalUrl, types: { 'text/markdown': `${canonicalUrl}.md` } },
  };
}
