/** The docs, page by page. The menu, the sitemap, `/llms.txt` and each page's heading all read this. */

/** Every page, in menu order. */
export const DOCS_PAGES = [
  {
    slug: 'connect',
    label: 'Connect',
    title: 'Run your store from Claude or ChatGPT',
    lede: 'Ask about orders, stock and sales. Start a sync or draft a product. You sign in with RebelShops in your browser, so there’s no key to copy.',
  },
  {
    slug: 'tools',
    label: 'Tools',
    title: 'What the assistant can do',
    lede: 'Each tool works only on stores you’ve approved, and only with a permission you’ve given.',
  },
  {
    slug: 'skills',
    label: 'Skills',
    title: 'Skills for everyday jobs',
    lede: 'A skill is a set of steps the assistant follows. You don’t need them: every tool also works with the connection alone.',
  },
  {
    slug: 'security',
    label: 'Security',
    title: 'What you share, and how to stop',
    lede: 'You decide what each app can see. RebelShops checks that decision on every request.',
  },
  {
    slug: 'troubleshooting',
    label: 'Troubleshooting',
    title: 'Find your message',
    lede: 'Look for the words you’re seeing, then follow the fix.',
  },
] as const;

/** The last part of a page's address. */
export type DocsSlug = (typeof DOCS_PAGES)[number]['slug'];

/** One entry of {@link DOCS_PAGES}. */
export type DocsPageInfo = (typeof DOCS_PAGES)[number];

/**
 * Look a page up.
 *
 * @param slug - Which one.
 * @returns Its entry.
 */
export function docsPage(slug: DocsSlug): DocsPageInfo {
  return DOCS_PAGES.find((page) => page.slug === slug)!;
}
