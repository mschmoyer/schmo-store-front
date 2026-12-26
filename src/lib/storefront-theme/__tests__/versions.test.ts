/**
 * @jest-environment node
 */

/**
 * Version history, against a real Postgres: numbering, pruning and media protection live in SQL, so
 * a mocked `db.query` would agree with anything. Local databases only.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { uniqueGif } from '@/lib/media/test-support/gif';

import { GET as getPage, PUT as putPage } from '@/app/api/admin/pages/[slug]/route';
import { POST as postPublish } from '@/app/api/admin/pages/[slug]/publish/route';
import { POST as postRestore } from '@/app/api/admin/storefront-theme/versions/[id]/restore/route';
import { GET as getVersions } from '@/app/api/admin/storefront-theme/versions/route';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { sweepUnusedMedia } from '@/lib/media/cleanup';
import { mediaUrl, storeMedia } from '@/lib/media/store';

import { getDraftTheme, getPublishedTheme, publishDraft, saveDraft } from '../db';
import {
  createPage,
  deletePage,
  getDraftPage,
  getPublishedPage,
  publishPage,
  unpublishPage,
  updatePage,
} from '../pages.db';
import { createSection } from '../sections';
import { keepUsable } from '../tolerant';
import { storefrontThemeInputSchema } from '../types';
import {
  listPublishedVersions,
  MAX_PUBLISHED_VERSIONS,
  restorePublishedVersion,
} from '../versions.db';

const url = process.env.DATABASE_URL ?? '';
const suite = /@?(localhost|127\.0\.0\.1)[:/]/.test(url) ? describe : describe.skip;

const ownerId = randomUUID();
const mine = randomUUID();
const theirs = randomUUID();

/** One text section holding the given words. */
const text = (body: string) => [
  { ...createSection('rich-text', '1'), settings: { heading: body } },
];

/** The heading of the first section, which is what these tests write. */
const heading = (sections: { settings: Record<string, unknown> }[] | undefined) =>
  sections?.[0]?.settings.heading;

/** Act as the owner of a store in the routes. */
const signInAs = (storeId: string) =>
  (requireAuth as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue({
    storeId,
    storeSlug: 'x',
    storeName: 'X',
  });

const request = (path: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost:3000${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const slugParams = (slug: string) => ({ params: Promise.resolve({ slug }) });
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

/** Rows left in the history for a store. */
async function rowCount(storeId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM published_versions WHERE store_id = $1',
    [storeId],
  );
  return rows[0].n;
}

suite('published versions', () => {
  beforeAll(async () => {
    await db.query(
      `INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'Version', 'Test')`,
      [ownerId, `versions-${ownerId}@example.test`],
    );
  });

  beforeEach(async () => {
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo)
       VALUES ($1::uuid, $3, 'Mine', 'versions-' || $1::text, TRUE),
              ($2::uuid, $3, 'Theirs', 'versions-' || $2::text, TRUE)`,
      [mine, theirs, ownerId],
    );
  });
  afterEach(() => db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [[mine, theirs]]));
  afterAll(async () => {
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  /** Publish the home page saying something. */
  async function publishHome(storeId: string, words: string) {
    await saveDraft(storeId, { preset: 'studio' }, text(words), { header: [] });
    await publishDraft(storeId);
  }

  /** Publish a page saying something, creating it first if needed. */
  async function publishAbout(storeId: string, words: string) {
    if (!(await getDraftPage(storeId, 'about'))) {
      await createPage(storeId, { slug: 'about', title: 'About' });
    }
    await updatePage(storeId, 'about', { title: `About ${words}`, sections: text(words) });
    await publishPage(storeId, 'about');
  }

  it('keeps the newest ten of each subject, and counts each separately', async () => {
    await publishAbout(mine, 'page');
    for (let n = 1; n <= MAX_PUBLISHED_VERSIONS + 3; n += 1) await publishHome(mine, `home ${n}`);

    const home = await listPublishedVersions(mine, null);
    expect(home.map((v) => v.version)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
    expect(heading(home[0].content.sections)).toBe('home 13');
    expect(home.map((v) => v.live)).toEqual([true, ...Array(9).fill(false)]);

    const about = await listPublishedVersions(mine, 'about');
    expect(about.map((v) => v.version)).toEqual([1]);
    expect(await rowCount(mine)).toBe(MAX_PUBLISHED_VERSIONS + 1);
  });

  it('does not spend a version on publishing the same thing twice', async () => {
    await publishHome(mine, 'same');
    await publishDraft(mine);
    await publishAbout(mine, 'same');
    await publishPage(mine, 'about');
    expect(await rowCount(mine)).toBe(2);
  });

  it('restores the home page, theme and menus to the draft and leaves the live shop alone', async () => {
    await publishHome(mine, 'good');
    await saveDraft(mine, { preset: 'voltage' }, text('bad'), {
      header: [{ label: 'Bad', href: '/bad' }],
    });
    await publishDraft(mine);

    const [, good] = await listPublishedVersions(mine, null);
    await restorePublishedVersion(mine, good.id);

    const draft = await getDraftTheme(mine);
    expect(heading(draft?.sections)).toBe('good');
    expect(draft?.raw).toEqual({ preset: 'studio' });
    expect(draft?.navigation).toEqual({ header: [] });
    expect(heading((await getPublishedTheme(mine))?.sections)).toBe('bad');

    await publishDraft(mine);
    expect((await listPublishedVersions(mine, null)).map((v) => v.live)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('restores a page without touching the home page', async () => {
    await publishHome(mine, 'home');
    await publishAbout(mine, 'good');
    await publishAbout(mine, 'bad');

    const [, good] = await listPublishedVersions(mine, 'about');
    await restorePublishedVersion(mine, good.id);

    expect(await getDraftPage(mine, 'about')).toMatchObject({ title: 'About good' });
    expect(heading((await getPublishedPage(mine, 'about'))?.sections)).toBe('bad');
    expect(heading((await getDraftTheme(mine))?.sections)).toBe('home');
  });

  it('hides another store\'s versions and pages, and refuses to restore them', async () => {
    await publishAbout(mine, 'mine');
    await publishAbout(theirs, 'theirs');
    await publishHome(theirs, 'theirs');
    signInAs(mine);

    const listed = await getVersions(request('/api/admin/storefront-theme/versions?page=about'));
    const { versions } = (await listed.json()).data;
    expect(versions).toHaveLength(1);
    expect(heading(versions[0].content.sections)).toBe('mine');
    const home = await getVersions(request('/api/admin/storefront-theme/versions'));
    expect((await home.json()).data.versions).toEqual([]);

    for (const slug of ['about', null]) {
      const [foreign] = await listPublishedVersions(theirs, slug);
      const refused = await postRestore(request('/x', 'POST'), idParams(foreign.id));
      expect(refused.status).toBe(404);
    }
    expect((await postRestore(request('/x', 'POST'), idParams('not-a-uuid'))).status).toBe(404);
    expect(heading((await getDraftPage(mine, 'about'))?.sections)).toBe('mine');

    await createPage(theirs, { slug: 'secret', title: 'Secret' });
    expect((await getPage(request('/x'), slugParams('secret'))).status).toBe(404);
    const write = await putPage(request('/x', 'PUT', { title: 'Mine now' }), slugParams('secret'));
    expect(write.status).toBe(404);
    expect((await postPublish(request('/x', 'POST'), slugParams('secret'))).status).toBe(404);
  });

  it('publishes the theme with a page only when asked, and never the home page\'s sections', async () => {
    await publishHome(mine, 'live home');
    await createPage(mine, { slug: 'about', title: 'About', sections: text('about') });
    await saveDraft(mine, { preset: 'voltage' }, text('unfinished home'), {
      header: [{ label: 'New', href: '/new' }],
    });
    signInAs(mine);

    await postPublish(request('/x', 'POST'), slugParams('about'));
    expect((await getPublishedTheme(mine))?.raw).toEqual({ preset: 'studio' });

    await postPublish(request('/x', 'POST', { includeTheme: true }), slugParams('about'));
    const live = await getPublishedTheme(mine);
    expect(live?.raw).toEqual({ preset: 'voltage' });
    expect(heading(live?.sections)).toBe('live home');
    expect(live?.navigation).toEqual({ header: [] });
    // The theme went live, so the home page's history has to be able to undo it.
    expect(await listPublishedVersions(mine, null)).toHaveLength(2);
  });

  it('keeps an image that only an old version shows', async () => {
    const upload = async () => {
      const bytes = uniqueGif();
      const { media } = await storeMedia(mine, new File([bytes], 'a.gif'), ownerId);
      return media.id as string;
    };
    const used = await upload();
    const unused = await upload();
    const withImage = [
      { ...createSection('image-with-text', '1'), settings: { image: mediaUrl(used) } },
    ];
    await createPage(mine, { slug: 'about', title: 'About', sections: withImage });
    await publishPage(mine, 'about');
    await publishAbout(mine, 'no picture');
    await db.query(
      `UPDATE product_media SET unreferenced_since = NOW() - INTERVAL '30 days' WHERE id = ANY($1::uuid[])`,
      [[used, unused]],
    );
    await sweepUnusedMedia();

    const { rows } = await db.query<{ id: string }>(
      'SELECT id FROM product_media WHERE id = ANY($1::uuid[])',
      [[used, unused]],
    );
    expect(rows.map((row) => row.id)).toEqual([used]);

    const [, old] = await listPublishedVersions(mine, 'about');
    await restorePublishedVersion(mine, old.id);
    expect((await getDraftPage(mine, 'about'))?.sections[0].settings.image).toBe(mediaUrl(used));
  });

  it('reads a version from another build without blanking the page or jamming later saves', async () => {
    await publishHome(mine, 'known');
    await db.query(
      `UPDATE published_versions
          SET theme = '{"preset":"studio","hologram":{"on":true},"shape":{"radius":"blob","density":"roomy"}}',
              sections = sections || '[{"id":"x-1","type":"hologram","enabled":true,"settings":{}}]'
        WHERE store_id = $1`,
      [mine],
    );
    const [version] = await listPublishedVersions(mine, null);
    await restorePublishedVersion(mine, version.id);

    const draft = await getDraftTheme(mine);
    expect(draft?.sections).toHaveLength(1);
    expect(draft?.raw).toEqual({ preset: 'studio', shape: { density: 'roomy' } });
    expect(storefrontThemeInputSchema.safeParse(draft?.raw).success).toBe(true);

    await db.query(
      `UPDATE published_versions SET sections = '[{"id":"x-1","type":"hologram"}]' WHERE store_id = $1`,
      [mine],
    );
    signInAs(mine);
    const refused = await postRestore(request('/x', 'POST'), idParams(version.id));
    expect(refused.status).toBe(409);
    expect((await getDraftTheme(mine))?.sections).toHaveLength(1);
  });

  it('leaves nothing behind when a page or a store is deleted, but survives an unpublish', async () => {
    await publishAbout(mine, 'one');
    await publishAbout(theirs, 'one');
    await unpublishPage(mine, 'about');
    expect((await listPublishedVersions(mine, 'about')).map((v) => v.live)).toEqual([false]);
    await updatePage(mine, 'about', { sections: text('two') });
    await publishPage(mine, 'about');
    expect((await listPublishedVersions(mine, 'about')).map((v) => v.version)).toEqual([2, 1]);

    await deletePage(mine, 'about');
    expect(await rowCount(mine)).toBe(0);
    expect(await rowCount(theirs)).toBe(1);
    await db.query('DELETE FROM stores WHERE id = $1', [theirs]);
    expect(await rowCount(theirs)).toBe(0);
  });
});

describe('keepUsable', () => {
  it('drops a list item it cannot repair rather than the whole document', () => {
    expect(
      keepUsable(storefrontThemeInputSchema, { version: 2, buttons: { style: 'soft', glow: 1 } }),
    ).toEqual({ buttons: { style: 'soft' } });
    expect(keepUsable(storefrontThemeInputSchema, 'nonsense')).toEqual({});
  });
});
