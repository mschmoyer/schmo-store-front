/**
 * What would change, in words, for whatever is open.
 *
 * Wraps `diffDocs`, which knows the theme and section lists, with what only this layer knows: a page
 * has a title and search settings, the home page has menus, and a custom page is not "the home page".
 */

import { diffDocs, type DiffEntry } from './diff';
import { sameDoc } from './reducer';
import type { CustomizerDoc, PageDetails } from './types';

/** Page fields worth naming, as shown in the rail. */
const PAGE_FIELDS: Array<{ label: string; read: (page: PageDetails) => string }> = [
  { label: 'Page title', read: (page) => page.title },
  { label: 'Search title', read: (page) => page.seo.metaTitle || 'not set' },
  { label: 'Search description', read: (page) => page.seo.metaDescription || 'not set' },
  { label: 'Hidden from search engines', read: (page) => (page.seo.noindex ? 'on' : 'off') },
];

/**
 * Compare two copies of the same page, or of the home page.
 * @param before - What is live, or null when nothing ever was
 * @param after - What would be
 * @returns Entries for the publish dialog and the version history
 */
export function diffDocuments(before: CustomizerDoc | null, after: CustomizerDoc): DiffEntry[] {
  if (!before) return diffDocs(before, after);

  const { page } = after;
  const goingLive = page !== undefined && before.page === undefined;
  const entries = diffDocs(before, goingLive ? { ...after, sections: before.sections } : after);

  if (goingLive) {
    entries.push({ group: 'Sections', label: `Puts "${page.title}" on your shop` });
  } else if (page && before.page) {
    for (const { label, read } of PAGE_FIELDS) {
      const [from, to] = [read(before.page), read(page)];
      if (from !== to) entries.push({ group: 'Sections', label, from, to, kind: 'text' });
    }
  }
  if (!sameDoc(before.navigation, after.navigation)) {
    entries.push({ group: 'Theme', label: 'Menus' });
  }
  // A theme setting the list above has no name for still has to be owned up to.
  if (
    !sameDoc(before.theme, after.theme) &&
    !entries.some((entry) => entry.group !== 'Sections' && entry.label !== 'Menus')
  ) {
    entries.push({ group: 'Theme', label: 'Other theme settings' });
  }

  return page
    ? entries.map((entry) => ({ ...entry, label: entry.label.replace('the home page', 'the page') }))
    : entries;
}

/** How many changes a version's summary names before it counts the rest. */
const SUMMARY_LENGTH = 2;

/**
 * Summarise one published version for the history list.
 * @param doc - The version
 * @param previous - The version before it, or null when that is no longer kept
 * @returns A short line, such as `Edited "Rich text" · Brand colour · 3 more`
 */
export function summariseVersion(doc: CustomizerDoc, previous: CustomizerDoc | null): string {
  const changes = previous ? diffDocuments(previous, doc).map((entry) => entry.label) : [];
  if (changes.length === 0) {
    const count = doc.sections.length;
    return `${count} ${count === 1 ? 'section' : 'sections'}`;
  }
  const rest = changes.length - SUMMARY_LENGTH;
  return [...changes.slice(0, SUMMARY_LENGTH), ...(rest > 0 ? [`${rest} more`] : [])].join(' · ');
}
