/**
 * @jest-environment node
 */

/**
 * Saving a blog post, theme or page that links to a deleted upload, through the real save functions
 * and a real Postgres. Local databases only, like the sweep's suite.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { PUT as putPost } from '@/app/api/blog/admin/[id]/route';
import { POST as createPost } from '@/app/api/blog/route';
import { PUT as putTheme } from '@/app/api/admin/storefront-theme/route';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { saveDraft } from '@/lib/storefront-theme/db';
import { createPage, updatePage } from '@/lib/storefront-theme/pages.db';
import type { Section } from '@/lib/storefront-theme/types';
import { ownMediaIds } from '../references';
import { mediaUrl, storeMedia } from '../store';
import { uniqueGif } from '@/lib/media/test-support/gif';

const id = randomUUID();

describe('ownMediaIds', () => {
  it.each([
    ['a bare value', mediaUrl(id)],
    ['Markdown', `text ![photo](${mediaUrl(id)}) text`],
    ['HTML', `<p><img src="${mediaUrl(id)}"></p>`],
    ['our own absolute address', `https://www.rebelshops.com${mediaUrl(id)}`],
    ['a nested theme setting', [{ settings: { slides: [{ image: mediaUrl(id.toUpperCase()) }] } }]]
  ])('finds an image in %s', (_label, value) => {
    expect(ownMediaIds(value)).toEqual([id]);
  });

  it.each([
    ['another host with the same path', `https://cdn.example.com${mediaUrl(id)}`],
    ['another host in HTML', `<img src="https://cdn.example.com${mediaUrl(id)}">`],
    ['a look-alike host', `https://rebelshops.com.example.org${mediaUrl(id)}`],
    ['our path inside a query', `https://proxy.example.com/?url=${mediaUrl(id)}`],
    ['an ordinary external image', 'https://images.example.com/a.png'],
    ['nothing', null]
  ])('ignores %s', (_label, value) => {
    expect(ownMediaIds(value)).toEqual([]);
  });
});

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const gone = mediaUrl(randomUUID());
const external = `https://cdn.example.com${gone}`;

/** The fields the blog editor posts, empty strings included. */
const post = (over: Record<string, unknown> = {}) => ({
  title: 'T', slug: `s-${randomUUID()}`, content: 'x', excerpt: 'e', featured_image: '', meta_title: 'MT',
  meta_description: 'MD', status: 'draft', published_at: '', scheduled_for: '', tags: ['a'],
  categories: ['News'], ...over
});
const request = (method: string, body: unknown) =>
  new NextRequest('http://localhost:3000/api', { method, body: JSON.stringify(body) });
const updatePost = (postId: string, body: unknown) =>
  putPost(request('PUT', body), { params: Promise.resolve({ id: postId }) });

/** Read a post back as stored. */
async function storedPost(postId: string) {
  const { rows } = await db.query('SELECT * FROM blog_posts WHERE id = $1', [postId]);
  return rows[0];
}

/** One section carrying an image, in the shape the customizer saves. */
const section = (image: string): Section =>
  ({ id: 'hero-1', type: 'hero', enabled: true, settings: { image } }) as unknown as Section;

(isLocal ? describe : describe.skip)('saving content that links to uploads', () => {
  let live: string;

  beforeAll(async () => {
    (requireAuth as unknown as ReturnType<typeof jest.fn>).mockResolvedValue({ storeId, userId: ownerId });
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'A', 'B')`, [
      ownerId,
      `refs-${ownerId}@example.test`
    ]);
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo)
       VALUES ($1::uuid, $2, 'Refs', 'refs-' || $1::text, TRUE)`,
      [storeId, ownerId]
    );
    const bytes = uniqueGif();
    live = (await storeMedia(storeId, new File([bytes], 'a.gif'), ownerId)).media.url as string;
  });

  afterAll(async () => {
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  describe('blog posts', () => {
    it.each([
      ['featured image', { featured_image: gone }],
      ['body', { content: `<p><img src="${gone}"></p>` }]
    ])('refuses a new post whose %s is a deleted upload', async (_label, over) => {
      const body = post(over);
      const response = await createPost(request('POST', body));
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain('no longer stored');
      const { rows } = await db.query('SELECT 1 FROM blog_posts WHERE slug = $1', [body.slug]);
      expect(rows).toHaveLength(0);
    });

    it('accepts stored and external images, and keeps every field through an edit', async () => {
      const created = await createPost(request('POST', post({ featured_image: live, content: external })));
      expect(created.status).toBe(201);
      const { id: postId } = (await created.json()).data;

      const edit = post({ featured_image: live, title: 'Edited', published_at: '2026-01-02T00:00:00Z' });
      expect((await updatePost(postId, edit)).status).toBe(200);
      const row = await storedPost(postId);
      expect(row).toMatchObject({
        title: 'Edited', featured_image_url: live, meta_title: 'MT', meta_description: 'MD', category: 'News'
      });
      expect(row.published_at).not.toBeNull();

      const refused = await updatePost(postId, post({ title: 'Lost', featured_image: gone }));
      expect(refused.status).toBe(422);
      expect(await storedPost(postId)).toMatchObject({ title: 'Edited', featured_image_url: live });
    });

    it('still lets a post with an old broken image be edited', async () => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO blog_posts (store_id, title, slug, content, featured_image_url)
         VALUES ($1, 'Old', $2, 'x', $3) RETURNING id`,
        [storeId, randomUUID(), gone]
      );
      expect((await updatePost(rows[0].id, post({ title: 'Fixed typo', featured_image: gone }))).status).toBe(200);
    });
  });

  describe('themes and pages', () => {
    it('refuses a theme section with a deleted upload, and leaves the draft as it was', async () => {
      await saveDraft(storeId, undefined, [section(live)]);
      const response = await putTheme(request('PUT', { sections: [section(gone)] }));
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain('no longer stored');
      const { rows } = await db.query('SELECT sections FROM storefront_themes WHERE store_id = $1', [storeId]);
      expect(rows).toHaveLength(1);
      expect(ownMediaIds(rows[0].sections)).toEqual(ownMediaIds(live));
    });

    it('refuses a deleted upload on a new page and on an existing one', async () => {
      await expect(
        createPage(storeId, { slug: 'about', title: 'About', sections: [section(gone)] })
      ).rejects.toMatchObject({ status: 422 });
      expect(await createPage(storeId, { slug: 'about', title: 'About', sections: [section(live)] })).not.toBeNull();
      await expect(updatePage(storeId, 'about', { sections: [section(gone)] })).rejects.toMatchObject({
        status: 422
      });
    });

    it('accepts external images', async () => {
      await saveDraft(storeId, undefined, [section(external)]);
      expect(await updatePage(storeId, 'about', { sections: [section(external)] })).not.toBeNull();
    });
  });
});
