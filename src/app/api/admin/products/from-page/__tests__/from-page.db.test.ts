/**
 * @jest-environment node
 */

/**
 * The three import routes with the real session check, against a real Postgres.
 *
 * The outside world is a local server. DNS answers come from a table, and sockets go to that server
 * after the route has decided the address is one it may dial.
 */

jest.unmock('@/lib/database/connection');
jest.unmock('@/lib/auth/session');
jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

import { randomUUID } from 'crypto';
import { lookup } from 'node:dns/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';

import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';

import { SESSION_TTL_SECONDS, setSessionCookie } from '@/lib/auth/session-cookie';
import type { PageDraft } from '@/lib/catalog/page-import/draft-schema';
import { readProductVariants } from '@/lib/catalog/variants.db';
import { db } from '@/lib/database/connection';

import { POST as copyImage } from '../image/route';
import { POST as preview } from '../preview/route';
import { POST as create } from '../route';

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);

interface Shop {
  userId: string;
  storeId: string;
  cookie: string;
}
const shops: Shop[] = [];
let mine: Shop;
let theirs: Shop;

/** What the outside server says, by path. */
let site: Record<string, (request: IncomingMessage, response: ServerResponse) => void> = {};
let asked: string[] = [];
const server = http.createServer((request, response) => {
  asked.push(request.url ?? '');
  const answer = site[request.url ?? ''];
  if (answer) answer(request, response);
  else response.writeHead(404).end();
});
const dns: Record<string, string> = {
  'supplier.example': '93.184.216.34', 'cdn.example': '93.184.216.35', 'inside.example': '10.0.0.5',
};

async function openShop(): Promise<Shop> {
  const shop = { userId: randomUUID(), storeId: randomUUID(), cookie: '' };
  await db.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name) VALUES ($1, $2, 'x', 'A', 'B')`,
    [shop.userId, `${shop.userId}@example.test`]
  );
  await db.query(
    `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo) VALUES ($1, $2, 'Import', $3, TRUE)`,
    [shop.storeId, shop.userId, `import-${shop.storeId}`]
  );
  const token = randomUUID();
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))`,
    [shop.userId, token, SESSION_TTL_SECONDS]
  );
  shop.cookie = setSessionCookie(NextResponse.json({}), token).headers.get('set-cookie')!.split(';')[0];
  shops.push(shop);
  return shop;
}

const send = (
  route: (request: NextRequest) => Promise<NextResponse>,
  body: unknown,
  { as = mine as Shop | null, origin = 'https://admin.test' } = {}
) =>
  route(
    new NextRequest('https://admin.test/api', {
      method: 'POST',
      headers: { origin, host: 'admin.test', ...(as ? { cookie: as.cookie } : {}) },
      body: JSON.stringify(body),
    })
  );

const draft = (over: Partial<PageDraft> = {}): PageDraft => ({
  name: 'Trail Cap', description: 'Light cap.', sku: '', barcode: '', vendor: 'Northwind', productType: 'Hats',
  categoryId: null, priceCents: 2400, costCents: 1050, weight: 3, weightUnit: 'oz', imageIds: [], options: [],
  variants: [], ...over,
});
const line = (size: string, over: Partial<PageDraft['variants'][number]> = {}): PageDraft['variants'][number] => ({
  options: [size], sku: '', barcode: '', priceCents: 2400, costCents: null, imageId: null, ...over,
});

const count = async (table: 'products' | 'product_media', shop = mine): Promise<number> =>
  Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE store_id = $1`, [shop.storeId])).rows[0].n);
const productRow = async (id: string) =>
  (await db.query<Record<string, unknown>>('SELECT * FROM products WHERE id = $1', [id])).rows[0];

const page = (body: string) => (_request: IncomingMessage, response: ServerResponse) =>
  void response.setHeader('content-type', 'text/html').end(body);
const jpeg = (color: string): Promise<Buffer> =>
  sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).jpeg().toBuffer();
const image = (bytes: Buffer, type = 'image/jpeg') => (_request: IncomingMessage, response: ServerResponse) =>
  void response.setHeader('content-type', type).end(bytes);

const CAP = `<script type="application/ld+json">${JSON.stringify({
  '@type': 'Product', name: 'Trail Cap', description: '<b>Light</b> cap.', sku: 'CAP-1',
  image: 'https://cdn.example/cap.jpg', offers: { price: '24.00', priceCurrency: 'USD' },
})}</script>`;

(isLocal ? describe : describe.skip)('importing a product from a page', () => {
  beforeAll(async () => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    jest.spyOn(https, 'request').mockImplementation(((options: http.RequestOptions, callback: (r: IncomingMessage) => void) =>
      http.request(
        { ...options, protocol: 'http:', port, hostname: '127.0.0.1', lookup: undefined }, callback
      )) as unknown as typeof https.request);
    (lookup as unknown as ReturnType<typeof jest.fn>).mockImplementation(async (host: string) => {
      if (!dns[host]) throw new Error('ENOTFOUND');
      return [{ address: dns[host], family: 4 }];
    });
    mine = await openShop();
    theirs = await openShop();
  });

  beforeEach(() => {
    asked = [];
    site = { '/cap': page(CAP) };
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    for (const { storeId, userId } of shops) {
      await db.query('DELETE FROM products WHERE store_id = $1', [storeId]);
      await db.query('DELETE FROM product_media WHERE store_id = $1', [storeId]);
      await db.query('DELETE FROM rate_limits WHERE key LIKE $1', [`page-import-%:${storeId}`]);
      await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
      await db.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    await db.close();
  });

  describe('who may use it', () => {
    const calls = [
      ['preview', preview, { url: 'https://supplier.example/cap' }],
      ['image', copyImage, { url: 'https://cdn.example/cap.jpg' }],
      ['create', create, draft()],
    ] as const;

    it.each(calls)('refuses %s when signed out, before contacting anyone', async (_name, route, body) => {
      const before = await count('products');
      expect((await send(route, body, { as: null })).status).toBe(401);
      expect((await send(route, body, { as: { ...mine, cookie: `${mine.cookie}x` } })).status).toBe(401);
      expect(asked).toEqual([]);
      expect(await count('products')).toBe(before);
    });

    it.each(calls)('refuses %s from another website', async (_name, route, body) => {
      expect((await send(route, body, { origin: 'https://evil.test' })).status).toBe(401);
      expect(asked).toEqual([]);
    });
  });

  describe('preview', () => {
    it('returns what the page says and writes nothing', async () => {
      const before = [await count('products'), await count('product_media')];
      const response = await send(preview, { url: 'supplier.example/cap' });
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data).toMatchObject({
        storeCurrency: 'USD', existing: null,
        page: {
          url: 'https://supplier.example/cap', name: 'Trail Cap', description: 'Light cap.', sku: 'CAP-1',
          images: [{ url: 'https://cdn.example/cap.jpg', main: true }],
        },
      });
      expect(asked).toEqual(['/cap']);
      expect([await count('products'), await count('product_media')]).toEqual(before);
    });

    it('points out a product this store has, and never one another store has', async () => {
      const add = (shop: Shop) =>
        db.query<{ id: string }>(
          `INSERT INTO products (store_id, sku, name, slug, base_price) VALUES ($1, 'cap-1', 'Old Cap', $2, 1) RETURNING id`,
          [shop.storeId, randomUUID()]
        );
      const other = (await add(theirs)).rows[0].id;
      expect((await (await send(preview, { url: 'https://supplier.example/cap' })).json()).data.existing).toBeNull();
      const own = (await add(mine)).rows[0].id;
      expect((await (await send(preview, { url: 'https://supplier.example/cap' })).json()).data.existing).toEqual({
        id: own, name: 'Old Cap',
      });
      await db.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [[own, other]]);
    });

    it.each([
      'https://127.0.0.1/cap', 'http://169.254.169.254/latest/meta-data/', 'https://localhost/cap', 'https://[::1]/cap',
      'https://inside.example/cap', 'https://nowhere.example/cap', 'file:///etc/passwd', 'https://supplier.example:8443/cap',
    ])('does not connect to %s, or say why', async (address) => {
      const response = await send(preview, { url: address });
      expect(response.status).toBe(422);
      expect((await response.json()).error).toMatch(/could not find a public website/);
      expect(asked).toEqual([]);
    });

    it('does not follow a redirect inside', async () => {
      site['/go'] = (_request, response) =>
        void response.writeHead(302, { location: 'https://inside.example/cap' }).end();
      expect((await send(preview, { url: 'https://supplier.example/go' })).status).toBe(422);
      expect(asked).toEqual(['/go']);
    });

    it.each([
      [403, /does not let automated tools/], [401, /needs a sign-in/], [429, /limiting how often/],
    ])('takes %i as the answer: one request, a plain reason, and none of the page', async (status, reason) => {
      site['/cap'] = (_request, response) =>
        void response.writeHead(status, { 'content-type': 'text/html' }).end(CAP);
      const response = await send(preview, { url: 'https://supplier.example/cap' });
      const body = await response.json();
      expect(response.status).toBe(422);
      expect(body.error).toMatch(reason);
      expect(body).not.toHaveProperty('data');
      expect(asked).toEqual(['/cap']);
    });

    it.each([[null], [{}], [{ url: '' }], [{ url: 5 }], [{ url: `https://x.example/${'a'.repeat(2_100)}` }],
      [{ url: 'https://supplier.example/cap', html: '<h1>Pasted</h1>' }]])('refuses the body %j', async (body) => {
      expect((await send(preview, body)).status).toBe(400);
      expect(asked).toEqual([]);
    });
  });

  describe('copying an image', () => {
    it('stores a copy in this store’s library', async () => {
      site['/cap.jpg'] = image(await jpeg('#336699'));
      const response = await send(copyImage, { url: 'https://cdn.example/cap.jpg' });
      expect(response.status).toBe(201);
      const { data } = await response.json();
      expect(data.url).toBe(`/api/media/${data.id}`);
      const { rows } = await db.query('SELECT store_id, uploaded_by FROM product_media WHERE id = $1', [data.id]);
      expect(rows[0]).toEqual({ store_id: mine.storeId, uploaded_by: mine.userId });
    });

    it.each([
      ['a page called an image', Buffer.from('<script>alert(1)</script>'), 'image/jpeg', 415],
      ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), 'image/svg+xml', 415],
      ['a page', Buffer.from('<h1>Hi</h1>'), 'text/html', 422],
    ])('refuses %s', async (_what, bytes, type, status) => {
      const before = await count('product_media');
      site['/x'] = image(bytes, type);
      expect((await send(copyImage, { url: 'https://cdn.example/x' })).status).toBe(status);
      expect(await count('product_media')).toBe(before);
    });

    it('does not fetch from a private address', async () => {
      expect((await send(copyImage, { url: 'https://inside.example/cap.jpg' })).status).toBe(422);
      expect(asked).toEqual([]);
    });

    it('says when the site refused, so that nothing more is asked of it', async () => {
      site['/cap.jpg'] = (_request, response) => void response.writeHead(403).end();
      const response = await send(copyImage, { url: 'https://cdn.example/cap.jpg' });
      expect(response.status).toBe(422);
      expect((await response.json()).code).toBe('SITE_REFUSED');
    });
  });

  describe('saving the review', () => {
    const copy = async (color: string, shop = mine): Promise<string> => {
      site['/one.jpg'] = image(await jpeg(color));
      return (await (await send(copyImage, { url: 'https://cdn.example/one.jpg' }, { as: shop })).json()).data.id;
    };
    const save = async (body: unknown) => {
      const response = await send(create, body);
      return { status: response.status, body: await response.json() };
    };

    it('makes a draft with the reviewed values and no stock', async () => {
      const id = await copy('#aa0000');
      const saved = await save(draft({ sku: 'NEW-1', imageIds: [id] }));
      expect(saved.status).toBe(201);
      expect(await productRow(saved.body.data.product.id)).toMatchObject({
        store_id: mine.storeId, status: 'draft', is_active: false, name: 'Trail Cap', sku: 'NEW-1', base_price: '24.00',
        cost_price: '10.50', vendor: 'Northwind', long_description: 'Light cap.', stock_quantity: 0,
        featured_image_url: `/api/media/${id}`,
      });
    });

    it('saves options as variants', async () => {
      const id = await copy('#00aa00');
      const saved = await save(
        draft({
          imageIds: [id],
          options: [{ name: 'Size', values: ['S', 'M'] }],
          variants: [line('S', { sku: 'NEW-S', imageId: id }), line('M', { priceCents: 2600 })],
        })
      );
      expect(saved.status).toBe(201);
      const stored = (await readProductVariants(mine.storeId, saved.body.data.product.id))!;
      expect(stored.options.map((option) => option.name)).toEqual(['Size']);
      expect(stored.variants).toMatchObject([
        { options: ['S'], sku: 'NEW-S', priceCents: 2400, imageMediaId: id, onHand: 0 },
        { options: ['M'], priceCents: 2600, imageMediaId: null, onHand: 0 },
      ]);
      expect(await productRow(saved.body.data.product.id)).toMatchObject({ status: 'draft', is_active: false });
    });

    it.each([
      ['status', 'active'], ['is_active', true], ['stock_quantity', 5], ['store_id', randomUUID()],
      ['featured_image_url', 'https://cdn.example/cap.jpg'],
    ])('has no way to set %s', async (key, value) => {
      const before = await count('products');
      expect((await save({ ...draft(), [key]: value })).status).toBe(400);
      expect(await count('products')).toBe(before);
    });

    it('accepts a category whose id Postgres can store, not only RFC 9562 ones', async () => {
      const id = randomUUID().replace(/^(.{14})./, '$10');
      await db.query(`INSERT INTO categories (id, store_id, name, slug) VALUES ($1, $2, 'Hats', $3)`, [id, mine.storeId, id]);
      const saved = await save(draft({ categoryId: id }));
      expect(saved.status).toBe(201);
      expect(await productRow(saved.body.data.product.id)).toMatchObject({ category_id: id });
    });

    it('refuses another store’s category and images', async () => {
      const before = await count('products');
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO categories (store_id, name, slug) VALUES ($1, 'Theirs', $2) RETURNING id`,
        [theirs.storeId, randomUUID()]
      );
      const category = await save(draft({ categoryId: rows[0].id }));
      expect(category.status).toBe(400);
      expect(category.body.error).toBe('That category no longer exists.');
      const foreign = await copy('#0000aa', theirs);
      expect((await save(draft({ imageIds: [foreign] }))).status).toBe(422);
      expect(
        (await save(
          draft({ options: [{ name: 'Size', values: ['S'] }], variants: [line('S', { imageId: foreign })] })
        )).status
      ).toBe(422);
      expect(await count('products')).toBe(before);
    });

    it('leaves nothing behind when a SKU is taken', async () => {
      await save(draft({ sku: 'TAKEN' }));
      const before = await count('products');
      const plain = await save(draft({ sku: 'taken' }));
      expect(plain.status).toBe(409);
      expect(plain.body.error).toMatch(/"taken" is already used/);
      const second = await save(
        draft({ options: [{ name: 'Size', values: ['S', 'M'] }], variants: [line('S'), line('M', { sku: 'Taken' })] })
      );
      expect(second.status).toBe(409);
      expect(await count('products')).toBe(before);
    });

    it('lets two stores use the same SKU', async () => {
      await save(draft({ sku: 'SHARED' }));
      expect((await send(create, draft({ sku: 'SHARED' }), { as: theirs })).status).toBe(201);
    });
  });

  it('stops a store that asks too often, and only that store', async () => {
    await db.query(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 30, now() + interval '5 minutes')
       ON CONFLICT (key) DO UPDATE SET count = 30, reset_at = EXCLUDED.reset_at`,
      [`page-import-preview:${mine.storeId}`]
    );
    expect((await send(preview, { url: 'https://supplier.example/cap' })).status).toBe(429);
    expect(asked).toEqual([]);
    expect((await send(preview, { url: 'https://supplier.example/cap' }, { as: theirs })).status).toBe(200);
  });
});
