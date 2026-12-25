/**
 * @jest-environment node
 */

/** Which store's rows reach a card, against a real Postgres. */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'crypto';

import { getBlogPost, getShareProducts } from '@/app/store/_lib/queries';
import { db } from '@/lib/database/connection';

import { getPublicShare } from '../load';

const suffix = randomUUID().slice(0, 8);
let owner: string;
const stores: Record<'mine' | 'other' | 'hidden', string> = { mine: '', other: '', hidden: '' };

async function addProduct(storeId: string, name: string, image: string | null, active = true): Promise<string> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, is_active, featured_image_url)
     VALUES ($1, $2, $2, $2, 5, $3, $4) RETURNING id`,
    [storeId, name, active, image],
  );
  return result.rows[0].id;
}

beforeAll(async () => {
  const user = await db.query<{ id: string }>(
    "INSERT INTO users (email, first_name, last_name) VALUES ($1, 'Share', 'Test') RETURNING id",
    [`share-${suffix}@example.test`],
  );
  owner = user.rows[0].id;
  for (const key of ['mine', 'other', 'hidden'] as const) {
    const store = await db.query<{ id: string }>(
      `INSERT INTO stores (owner_id, store_name, store_slug, is_public, is_active)
       VALUES ($1, $2, $2, $3, true) RETURNING id`,
      [owner, `${key}-${suffix}`, key !== 'hidden'],
    );
    stores[key] = store.rows[0].id;
  }
});

afterAll(async () => {
  await db.query('DELETE FROM users WHERE id = $1', [owner]);
});

it("shows only this store's active products that have a picture, in the order picked", async () => {
  const first = await addProduct(stores.mine, 'first', '/demo/1.png');
  const second = await addProduct(stores.mine, 'second', '/demo/2.png');
  const draft = await addProduct(stores.mine, 'draft', '/demo/3.png', false);
  const plain = await addProduct(stores.mine, 'plain', null);
  const theirs = await addProduct(stores.other, 'theirs', '/demo/4.png');

  const picked = await getShareProducts(stores.mine, [second, theirs, draft, plain, first], 5);
  expect(picked.map((product) => product.id)).toEqual([second, first]);

  const automatic = await getShareProducts(stores.mine, [], 5);
  expect(automatic.map((product) => product.id).sort()).toEqual([first, second].sort());
});

it('has no card for a store that is not published', async () => {
  await expect(getPublicShare(`hidden-${suffix}`)).resolves.toBeNull();
  await expect(getPublicShare(`mine-${suffix}`)).resolves.toMatchObject({ store: { id: stores.mine } });
});

it("finds a post only in its own store, and only once it is published", async () => {
  const add = (slug: string, status: string) =>
    db.query("INSERT INTO blog_posts (store_id, title, slug, content, status) VALUES ($1, $2, $2, 'x', $3)", [
      stores.mine,
      slug,
      status,
    ]);
  await Promise.all([add('live', 'published'), add('unfinished', 'draft')]);
  await expect(getBlogPost(stores.mine, 'live')).resolves.toMatchObject({ title: 'live' });
  await expect(getBlogPost(stores.other, 'live')).resolves.toBeNull();
  await expect(getBlogPost(stores.mine, 'unfinished')).resolves.toBeNull();
});
