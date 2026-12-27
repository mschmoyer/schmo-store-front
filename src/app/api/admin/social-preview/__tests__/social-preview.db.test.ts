/**
 * @jest-environment node
 */

/** The link preview routes with the real session check, against a real Postgres. Only drawing is faked. */

jest.unmock('@/lib/database/connection');
jest.unmock('@/lib/auth/session');
jest.mock('../../../../../lib/social-preview/render', () => ({ renderStoreCard: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { uniqueGif } from '@/lib/media/test-support/gif';

import { SESSION_TTL_SECONDS, setSessionCookie } from '@/lib/auth/session-cookie';
import { db } from '@/lib/database/connection';
import { deleteMedia, mediaUrl, storeMedia } from '@/lib/media/store';
import { renderStoreCard } from '@/lib/social-preview/render';
import { DEFAULT_SOCIAL_PREVIEW, type SocialPreviewSettings } from '@/lib/social-preview/settings';
import { invalidateThemeCache } from '@/lib/storefront-theme/db';

import { POST } from '../render/route';
import { GET, PUT } from '../route';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const draw = renderStoreCard as unknown as ReturnType<typeof jest.fn>;

interface Shop {
  userId: string;
  storeId: string;
  slug: string;
  cookie: string;
}
const shops: Shop[] = [];
let mine: Shop;
let theirs: Shop;

async function openShop(name: string): Promise<Shop> {
  const shop = { userId: randomUUID(), storeId: randomUUID(), slug: `card-${randomUUID()}`, cookie: '' };
  shops.push(shop);
  await db.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name) VALUES ($1, $2, 'x', 'A', 'B')`,
    [shop.userId, `${shop.userId}@example.test`]
  );
  await db.query(
    `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
     VALUES ($1, $2, $3, $4, TRUE, TRUE, TRUE)`,
    [shop.storeId, shop.userId, name, shop.slug]
  );
  const token = randomUUID();
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))`,
    [shop.userId, token, SESSION_TTL_SECONDS]
  );
  shop.cookie = setSessionCookie(NextResponse.json({}), token).headers.get('set-cookie')!.split(';')[0];
  return shop;
}

async function addProduct(
  shop: Shop,
  name: string,
  over: { image?: string | null; gallery?: string[]; featured?: boolean; status?: 'active' | 'draft' } = {}
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, featured_image_url, gallery_images, is_featured, status)
     VALUES ($1, $2::text, $3, $2::text, 1, $4, $5, $6, $7) RETURNING id`,
    [shop.storeId, randomUUID(), name, over.image === undefined ? '/p.jpg' : over.image, over.gallery ?? [],
      over.featured ?? false, over.status ?? 'active']
  );
  return rows[0].id;
}

/** Store a distinct 1x1 image. */
async function upload(shop: Shop): Promise<string> {
  const bytes = uniqueGif();
  const { media } = await storeMedia(shop.storeId, new File([bytes], 'a.gif'), shop.userId);
  return media.id as string;
}

type Handler = (request: NextRequest) => Promise<NextResponse>;
interface Caller {
  as?: Shop | null;
  origin?: string;
}

const call = (handler: Handler, method: string, body: unknown, { as = mine, origin = 'https://admin.test' }: Caller = {}) =>
  handler(
    new NextRequest('https://admin.test/api', {
      method,
      headers: { origin, host: 'admin.test', ...(as ? { cookie: as.cookie } : {}) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    })
  );

const settings = (over: Partial<SocialPreviewSettings> = {}): SocialPreviewSettings => ({ ...DEFAULT_SOCIAL_PREVIEW, ...over });
const read = async (as = mine) => (await call(GET, 'GET', null, { as })).json();
const save = async (over: Record<string, unknown>, as = mine) => {
  const response = await call(PUT, 'PUT', { ...DEFAULT_SOCIAL_PREVIEW, ...over }, { as });
  return { status: response.status, body: await response.json() };
};
const render = (over: Record<string, unknown>, as = mine) =>
  call(POST, 'POST', { ...DEFAULT_SOCIAL_PREVIEW, ...over }, { as });
const setStore = (column: string, value: string | boolean | null) =>
  db.query(`UPDATE stores SET ${column} = $2 WHERE id = $1`, [mine.storeId, value]);

(isLocal ? describe : describe.skip)('link preview settings', () => {
  beforeAll(async () => {
    mine = await openShop('Mine');
    theirs = await openShop('Theirs');
  });

  beforeEach(async () => {
    draw.mockReset().mockResolvedValue({ bytes: Buffer.from('card'), contentType: 'image/png' });
    await db.query(`DELETE FROM store_config WHERE store_id = ANY($1::uuid[])`, [shops.map((shop) => shop.storeId)]);
  });

  afterAll(async () => {
    for (const { storeId, userId } of shops) {
      await db.query('DELETE FROM products WHERE store_id = $1', [storeId]);
      await db.query('DELETE FROM product_media WHERE store_id = $1', [storeId]);
      await db.query('DELETE FROM rate_limits WHERE key = $1', [`social-preview-render:${storeId}`]);
      await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
      await db.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    await db.close();
  });

  describe('who may use it', () => {
    it.each([
      ['reading', GET, 'GET'], ['saving', PUT, 'PUT'], ['drawing', POST, 'POST'],
    ] as const)('refuses %s when signed out', async (_name, handler, method) => {
      const response = await call(handler, method, settings(), { as: null });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ success: false, error: 'Authentication required' });
      expect(draw).not.toHaveBeenCalled();
    });

    it.each([['saving', PUT, 'PUT'], ['drawing', POST, 'POST']] as const)(
      'refuses %s from another website', async (_name, handler, method) => {
        expect((await call(handler, method, settings(), { origin: 'https://evil.test' })).status).toBe(401);
      }
    );
  });

  describe('saving', () => {
    it('returns what it stored, and reads it back', async () => {
      const chosen = settings({
        headline: 'Made slowly', layout: 'products', ground: 'brand', imageFocus: 'top',
        image: 'https://cdn.example/a.jpg', productIds: [await addProduct(mine, 'Cap')], shareTitle: 'Come in',
      });
      expect(await save(chosen)).toEqual({ status: 200, body: { success: true, settings: chosen } });
      expect((await read()).settings).toEqual(chosen);

      await save({ headline: 'Changed' });
      expect((await read()).settings).toEqual(settings({ headline: 'Changed' }));
      const { rows } = await db.query(
        `SELECT config_type, is_public FROM store_config WHERE store_id = $1 AND config_key = 'social_preview'`,
        [mine.storeId]
      );
      expect(rows).toEqual([{ config_type: 'json', is_public: false }]);
    });

    it('keeps each store’s settings to itself', async () => {
      await save({ headline: 'Mine' });
      expect((await read(theirs)).settings).toEqual(DEFAULT_SOCIAL_PREVIEW);
      await save({ headline: 'Theirs' }, theirs);
      expect((await read()).settings.headline).toBe('Mine');
    });

    it('refuses a bad setting by name, and stores nothing', async () => {
      await save({ headline: 'Before' });
      const { status, body } = await save({ headline: 'x'.repeat(61), layout: 'collage' });
      expect(status).toBe(422);
      expect(body).toEqual({
        success: false,
        error: expect.any(String),
        fields: { headline: expect.stringContaining('60 characters'), layout: expect.any(String) },
      });
      expect((await read()).settings.headline).toBe('Before');
    });

    it('refuses uploaded artwork with no artwork', async () => {
      const { status, body } = await save({ source: 'uploaded' });
      expect(status).toBe(422);
      expect(body.error).toMatch(/Upload your artwork/);
      expect(body.fields.uploadedImage).toBe(body.error);
    });

    it('refuses a body that is not settings', async () => {
      expect((await call(PUT, 'PUT', null)).status).toBe(400);
    });

    it('refuses products that are another store’s, unpublished or gone', async () => {
      const own = await addProduct(mine, 'Own');
      for (const [bad, reason] of [
        [await addProduct(theirs, 'Foreign'), /no longer in your store/],
        [randomUUID(), /no longer in your store/],
        [await addProduct(mine, 'Draft', { status: 'draft' }), /not published/],
      ] as const) {
        const { status, body } = await save({ layout: 'products', productIds: [own, bad] });
        expect(status).toBe(422);
        expect(body.fields.productIds).toMatch(reason);
      }
      expect((await read()).settings.productIds).toEqual([]);
    });

    it('lets go of a product kept from a layout no longer in use', async () => {
      expect((await save({ layout: 'photo', productIds: [randomUUID()] })).status).toBe(200);
    });

    it.each(['uploadedImage', 'image', 'logo'])('refuses a deleted upload as %s, and stores nothing', async (field) => {
      const id = await upload(mine);
      const kept = await save({ [field]: mediaUrl(id) });
      expect(kept.status).toBe(200);

      const gone = await upload(mine);
      await deleteMedia(mine.storeId, gone);
      const { status, body } = await save({ [field]: mediaUrl(gone) });
      expect(status).toBe(422);
      expect(body.error).toMatch(/no longer stored/);
      expect((await read()).settings[field]).toBe(mediaUrl(id));
    });
  });

  describe('reading', () => {
    it('falls back through what the store has', async () => {
      const { defaults, store } = await read();
      expect(defaults).toEqual({
        headline: 'Mine', tagline: '', image: '', logo: '', shareTitle: 'Mine', shareDescription: 'Shop Mine.',
      });
      expect(store).toEqual({
        name: 'Mine', slug: mine.slug, url: expect.stringMatching(new RegExp(`^https?://.+/store/${mine.slug}$`)), isPublic: true,
      });

      await setStore('store_description', 'Hats.');
      expect((await read()).defaults).toMatchObject({ tagline: 'Hats.', shareDescription: 'Hats.' });
      await setStore('hero_title', 'Hats, slowly');
      await setStore('meta_title', 'Mine | Hats');
      await setStore('meta_description', 'Hats for sale.');
      await setStore('logo_url', '/logo.png');
      expect((await read()).defaults).toMatchObject({
        tagline: 'Hats, slowly', logo: '/logo.png', shareTitle: 'Mine | Hats', shareDescription: 'Hats for sale.',
      });
    });

    it('uses the picture the home page opens with', async () => {
      const hero = (id: string, enabled: boolean, image: string) => ({ id, type: 'hero', enabled, settings: { image } });
      await db.query(
        `INSERT INTO storefront_themes (store_id, status, theme, sections)
         VALUES ($1, 'published', '{}', $2), ($1, 'draft', '{}', $3)`,
        [
          mine.storeId,
          JSON.stringify([hero('a', false, '/hidden.jpg'), hero('b', true, '/live.jpg')]),
          JSON.stringify([hero('a', true, '/draft.jpg')]),
        ]
      );
      invalidateThemeCache(mine.storeId);
      expect((await read()).defaults.image).toBe('/live.jpg');

      await db.query(
        `INSERT INTO store_config (store_id, config_key, config_value, is_public) VALUES ($1, 'hero_image_url', '/own.jpg', true)`,
        [mine.storeId]
      );
      expect((await read()).defaults.image).toBe('/live.jpg');
      await db.query(`UPDATE storefront_themes SET sections = '[]' WHERE store_id = $1`, [mine.storeId]);
      invalidateThemeCache(mine.storeId);
      expect((await read()).defaults.image).toBe('/own.jpg');
    });

    it('offers this store’s published products that have a picture, featured first', async () => {
      const shop = await openShop('Picker');
      const plain = await addProduct(shop, 'Plain');
      const star = await addProduct(shop, 'Star', { featured: true });
      const gallery = await addProduct(shop, 'Gallery', { image: null, gallery: ['/g.jpg'] });
      await addProduct(shop, 'Bare', { image: null });
      await addProduct(shop, 'Draft', { status: 'draft' });
      await db.query(`UPDATE products SET created_at = now() - interval '1 day' WHERE id = ANY($1::uuid[])`, [[plain, star]]);

      const { products, publishedProducts } = await read(shop);
      expect(products).toEqual([
        { id: star, name: 'Star', imageUrl: '/p.jpg' },
        { id: gallery, name: 'Gallery', imageUrl: '/g.jpg' },
        { id: plain, name: 'Plain', imageUrl: '/p.jpg' },
      ]);
      expect(publishedProducts).toBe(4);
    });

    it('says when shoppers cannot see the store', async () => {
      await setStore('is_public', false);
      expect((await read()).store.isPublic).toBe(false);
      await setStore('is_public', true);
    });
  });

  describe('drawing unsaved settings', () => {
    it('returns the image for this store and saves nothing', async () => {
      const response = await render({ headline: 'Trying it' });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('card');
      expect(draw.mock.calls).toEqual([[mine.storeId, { settings: settings({ headline: 'Trying it' }) }]]);
      expect((await read()).settings).toEqual(DEFAULT_SOCIAL_PREVIEW);
    });

    it('refuses what saving would refuse, before drawing', async () => {
      const gone = await upload(mine);
      await deleteMedia(mine.storeId, gone);
      for (const over of [
        { source: 'uploaded' }, { layout: 'collage' }, { layout: 'products', productIds: [await addProduct(theirs, 'Foreign')] },
        { image: mediaUrl(gone) },
      ]) {
        const response = await render(over);
        expect(response.status).toBe(422);
        expect((await response.json()).success).toBe(false);
      }
      expect(draw).not.toHaveBeenCalled();
    });

    it('reports a store that is not there', async () => {
      draw.mockResolvedValue(null);
      expect((await render({})).status).toBe(404);
    });

    it('stops a store that asks too often, and only that store', async () => {
      await db.query(
        `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 60, now() + interval '1 minute')
         ON CONFLICT (key) DO UPDATE SET count = 60, reset_at = EXCLUDED.reset_at`,
        [`social-preview-render:${mine.storeId}`]
      );
      const refused = await render({});
      expect(refused.status).toBe(429);
      expect((await refused.json()).error).toMatch(/Try again in \d+ seconds/);
      expect(draw).not.toHaveBeenCalled();
      expect((await render({}, theirs)).status).toBe(200);
    });
  });
});
