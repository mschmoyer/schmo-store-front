/**
 * The last few published versions of the home page and of each custom page (migration 049).
 *
 * A version is a copy of the live row, taken in the transaction that published it. Restoring writes
 * the copy into the **draft**, never the live row: the merchant sees it before a shopper does, and a
 * mistaken restore costs nothing.
 *
 * Every query carries `store_id`. A version id is a UUID, but it arrives in a URL, and another
 * store's must answer exactly like one that never existed.
 */

import type { QueryResult } from 'pg';

import { AdminApiError } from '@/lib/api/AdminApiError';
import { db } from '@/lib/database';

import { storeNavigationSchema, type StoreNavigation } from './navigation';
import { pageSeoSchema, type PageSeo } from './pages';
import { normalizeSections } from './sections';
import { keepUsable } from './tolerant';
import { storefrontThemeInputSchema, type Section, type StorefrontThemeInput } from './types';

/** How many versions each subject keeps. */
export const MAX_PUBLISHED_VERSIONS = 10;

/** The pool, or a client inside a transaction. */
interface Queryable {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

/** What a version holds, readable by this build. */
export type VersionContent =
  | {
      pageSlug: null;
      theme: StorefrontThemeInput;
      sections: Section[];
      navigation: StoreNavigation;
    }
  | { pageSlug: string; title: string; sections: Section[]; seo: PageSeo };

/** One entry in the version history. */
export interface PublishedVersion {
  id: string;
  version: number;
  publishedAt: string;
  /** Whether this is what shoppers see now. False for all of them once a page is unpublished. */
  live: boolean;
  content: VersionContent;
}

interface VersionRow extends Record<string, unknown> {
  id: string;
  page_slug: string | null;
  version: number;
  title: string | null;
  theme: unknown;
  sections: unknown;
  navigation: unknown;
  seo: unknown;
  published_at: Date;
}

const COLUMNS =
  'v.id, v.page_slug, v.version, v.title, v.theme, v.sections, v.navigation, v.seo, v.published_at';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Read a stored version the way a draft is read, leaving out what this build does not know.
 * @param row - Raw row
 * @returns Its content
 */
function toContent(row: VersionRow): VersionContent {
  const { sections } = normalizeSections(row.sections);
  if (row.page_slug === null) {
    return {
      pageSlug: null,
      theme: keepUsable(storefrontThemeInputSchema, row.theme) as StorefrontThemeInput,
      sections,
      navigation: keepUsable(storeNavigationSchema, row.navigation) as StoreNavigation,
    };
  }
  return {
    pageSlug: row.page_slug,
    title: row.title ?? row.page_slug,
    sections,
    seo: keepUsable(pageSeoSchema, row.seo),
  };
}

/**
 * Copy the live row into the history and drop what no longer fits.
 *
 * Call it inside the publishing transaction, after the live row is written: that row's lock is what
 * gives two publishes at once different numbers. Publishing something identical to the newest
 * version records nothing, so pressing Publish twice cannot push the last good version out.
 *
 * @param tx - The publishing transaction
 * @param storeId - Store UUID
 * @param pageSlug - The page published, or null for the home page, theme and menus
 */
export async function recordPublishedVersion(
  tx: Queryable,
  storeId: string,
  pageSlug: string | null,
): Promise<void> {
  const newest = (columns: string) => `
    (SELECT ${columns} FROM published_versions v
      WHERE v.store_id = $1 AND COALESCE(v.page_slug, '') = COALESCE($2::text, '')
      ORDER BY v.version DESC LIMIT 1)`;

  if (pageSlug === null) {
    await tx.query(
      `INSERT INTO published_versions (store_id, page_slug, version, theme, sections, navigation)
       SELECT t.store_id, $2::text, COALESCE(${newest('v.version')}, 0) + 1,
              t.theme, t.sections, t.navigation
         FROM storefront_themes t
        WHERE t.store_id = $1 AND t.status = 'published'
          AND ${newest(
            'v.theme = t.theme AND v.sections = t.sections AND v.navigation = t.navigation',
          )} IS NOT TRUE`,
      [storeId, pageSlug],
    );
  } else {
    await tx.query(
      `INSERT INTO published_versions (store_id, page_slug, version, title, sections, seo)
       SELECT p.store_id, p.slug, COALESCE(${newest('v.version')}, 0) + 1, p.title, p.sections, p.seo
         FROM store_pages p
        WHERE p.store_id = $1 AND p.slug = $2::text AND p.status = 'published'
          AND ${newest(
            'v.title = p.title AND v.sections = p.sections AND v.seo = p.seo',
          )} IS NOT TRUE`,
      [storeId, pageSlug],
    );
  }

  await tx.query(
    `DELETE FROM published_versions
      WHERE store_id = $1 AND COALESCE(page_slug, '') = COALESCE($2::text, '')
        AND version <= COALESCE(${newest('v.version')}, 0) - $3::int`,
    [storeId, pageSlug, MAX_PUBLISHED_VERSIONS],
  );
}

/**
 * The published versions of one subject, newest first.
 * @param storeId - Store UUID
 * @param pageSlug - A custom page, or null for the home page, theme and menus
 * @returns At most {@link MAX_PUBLISHED_VERSIONS} versions
 */
export async function listPublishedVersions(
  storeId: string,
  pageSlug: string | null,
): Promise<PublishedVersion[]> {
  if (!storeId) return [];

  const { rows } = await db.query<VersionRow & { live: boolean }>(
    `SELECT ${COLUMNS},
            CASE WHEN v.page_slug IS NULL
                 THEN EXISTS (SELECT 1 FROM storefront_themes t
                               WHERE t.store_id = v.store_id AND t.status = 'published'
                                 AND t.theme = v.theme AND t.sections = v.sections
                                 AND t.navigation = v.navigation)
                 ELSE EXISTS (SELECT 1 FROM store_pages p
                               WHERE p.store_id = v.store_id AND p.slug = v.page_slug
                                 AND p.status = 'published' AND p.title = v.title
                                 AND p.sections = v.sections AND p.seo = v.seo)
            END AS live
       FROM published_versions v
      WHERE v.store_id = $1 AND COALESCE(v.page_slug, '') = COALESCE($2::text, '')
      ORDER BY v.version DESC
      LIMIT $3`,
    [storeId, pageSlug, MAX_PUBLISHED_VERSIONS],
  );

  // An older version restored and published again matches twice; only the newest one is "live".
  const live = rows.findIndex((row) => row.live);
  return rows.map((row, index) => ({
    id: row.id,
    version: Number(row.version),
    publishedAt: new Date(row.published_at).toISOString(),
    live: index === live,
    content: toContent(row),
  }));
}

/**
 * Copy a published version into the draft it came from. The live shop is not touched.
 *
 * Images are not checked against the library as an ordinary save would: the version itself kept them
 * from being swept, and one that was already broken when published must not block the way back.
 *
 * @param storeId - The signed-in merchant's store
 * @param versionId - The version to restore
 * @returns What the draft now holds, or null when this store has no such version or page
 * @throws {AdminApiError} 409 when nothing in the version can be shown by this build
 */
export async function restorePublishedVersion(
  storeId: string,
  versionId: string,
): Promise<VersionContent | null> {
  if (!storeId || !UUID.test(versionId)) return null;

  return db.transaction(async (tx: Queryable) => {
    const { rows } = await tx.query<VersionRow>(
      `SELECT ${COLUMNS} FROM published_versions v WHERE v.store_id = $1 AND v.id = $2`,
      [storeId, versionId],
    );
    if (rows.length === 0) return null;

    const content = toContent(rows[0]);
    const stored = rows[0].sections;
    if (Array.isArray(stored) && stored.length > 0 && content.sections.length === 0) {
      throw new AdminApiError(
        'This version only has sections the editor no longer supports, so restoring it would leave ' +
          'the page empty. Your draft was not changed.',
        409,
      );
    }

    if (content.pageSlug === null) {
      await tx.query(
        `INSERT INTO storefront_themes (store_id, status, theme, sections, navigation)
         VALUES ($1, 'draft', $2::jsonb, $3::jsonb, $4::jsonb)
         ON CONFLICT (store_id, status) DO UPDATE
            SET theme = EXCLUDED.theme, sections = EXCLUDED.sections,
                navigation = EXCLUDED.navigation,
                version = storefront_themes.version + 1, updated_at = NOW()`,
        [
          storeId,
          JSON.stringify(content.theme),
          JSON.stringify(content.sections),
          JSON.stringify(content.navigation),
        ],
      );
      return content;
    }

    const updated = await tx.query(
      `UPDATE store_pages
          SET title = $3, sections = $4::jsonb, seo = $5::jsonb,
              version = version + 1, updated_at = NOW()
        WHERE store_id = $1 AND slug = $2 AND status = 'draft'`,
      [
        storeId,
        content.pageSlug,
        content.title,
        JSON.stringify(content.sections),
        JSON.stringify(content.seo),
      ],
    );
    return updated.rowCount ? content : null;
  });
}
