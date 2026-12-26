/**
 * @jest-environment node
 */

/** What someone without an account can make the server do, over and over. Real Postgres. */

// Drawing needs WebAssembly that Jest cannot load. What is under test is whether it is asked for.
jest.mock('next/og', () => ({ ImageResponse: class extends Response {} }));

import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { GET as health } from '@/app/api/health/route';
import { GET as media } from '@/app/api/media/[mediaId]/route';
import { GET as shopIcon } from '@/app/api/shop-icon/route';
import { POST as click } from '@/app/api/storefront/click/route';
import { GET as product } from '@/app/api/stores/[storeId]/products/[productId]/route';
import { POST as visit } from '@/app/api/visitors/route';
import { newMerchant, removeMerchants } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { hashClientIp } from '@/lib/analytics/storefront-clicks';
import { storeMedia } from '@/lib/media/store';

const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36';
const address = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join('.')}`;
const from = (ip: string, path: string, body?: unknown) =>
  new NextRequest(`https://shop.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-forwarded-for': ip, 'user-agent': BROWSER },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
/** The limiter's key for an address. */
const key = (name: string, ip: string) => `${name}:${hashClientIp(ip)}`;
const used: string[] = [];
/** Record earlier calls against a limit. */
const spend = async (name: string, ip: string, count: number) => {
  used.push(key(name, ip));
  await db.query(`INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, $2, now() + interval '10 minutes')`, [key(name, ip), count]);
};
const countOf = async (sql: string, id: string) => (await db.query<{ n: number }>(sql, [id])).rows[0].n;

let storeId = '';
beforeAll(async () => {
  ({ storeId } = await newMerchant());
});
afterAll(async () => {
  await db.query('DELETE FROM rate_limits WHERE key = ANY($1::text[])', [used]);
  await removeMerchants();
  await getPool().end();
});

const ICON = '/api/shop-icon?size=32&letter=F&ground=1b4dff&ink=ffffff';

it('stops drawing icons for an address that keeps asking for new ones', async () => {
  const [busy, other] = [address(), address()];
  await spend('icon', busy, 600);
  expect((await shopIcon(from(busy, ICON))).status).toBe(429);
  expect((await shopIcon(from(other, ICON))).status).toBe(200);
  used.push(key('icon', other));

  const square = await sharp({ create: { width: 9, height: 9, channels: 3, background: 'red' } }).png().toBuffer();
  const { media: { id } } = await storeMedia(storeId, new File([new Uint8Array(square)], 'a.png'));
  const context = { params: Promise.resolve({ mediaId: id }) };
  expect((await media(from(busy, `/api/media/${id}?icon=32`), context)).status).toBe(429);
  expect((await media(from(busy, `/api/media/${id}`), context)).status).toBe(200);
});

it('goes on showing a product to an address whose views have stopped counting', async () => {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, is_active) VALUES ($1, 'V', 'V', 'v', 5, true) RETURNING id`,
    [storeId]
  );
  const context = { params: Promise.resolve({ storeId, productId: rows[0].id }) };
  const views = () => countOf('SELECT count(*)::int AS n FROM page_analytics WHERE product_id = $1', rows[0].id);
  const [busy, other] = [address(), address()];
  await spend('product-view', busy, 300);
  expect((await product(from(busy, '/x'), context)).status).toBe(200);
  expect(await views()).toBe(0);
  expect((await product(from(other, '/x'), context)).status).toBe(200);
  expect(await views()).toBe(1);
  used.push(key('product-view', other));
});

it('stores no more clicks once an address has had its day’s worth, whichever instance it reaches', async () => {
  const clicks = () => countOf('SELECT count(*)::int AS n FROM storefront_click_events WHERE store_id = $1', storeId);
  const ip = address();
  expect((await click(from(ip, '/x', { storeId }))).status).toBe(202);
  expect(await clicks()).toBe(1);
  await db.query(`UPDATE rate_limits SET count = 1500 WHERE key LIKE $1`, [`click:${storeId}|%`]);
  expect((await click(from(ip, '/x', { storeId }))).status).toBe(202);
  expect(await clicks()).toBe(1);
  await db.query('DELETE FROM rate_limits WHERE key LIKE $1', [`click:${storeId}|%`]);
});

it('records a visit whose page address is too long or not text', async () => {
  for (const pagePath of ['/'.padEnd(5000, 'x'), { nested: true }]) {
    const ip = address();
    used.push(key('visitors', ip));
    expect((await visit(from(ip, '/x', { storeId, pagePath }))).status).toBe(200);
  }
});

it('tells the public whether the site is up and an operator everything else', async () => {
  const secret = randomUUID();
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = secret;
  const ask = async (authorization?: string) =>
    (await health(new Request('https://shop.test/api/health', { headers: authorization ? { authorization } : {} }))).json();
  try {
    expect(Object.keys(await ask())).toEqual(['status', 'timestamp']);
    expect(Object.keys(await ask('Bearer wrong'))).toEqual(['status', 'timestamp']);
    expect(await ask(`Bearer ${secret}`)).toMatchObject({ status: 'ok', database: { status: 'ok' }, migrations: { status: 'ok' } });
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});
