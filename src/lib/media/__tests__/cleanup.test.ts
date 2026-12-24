/**
 * @jest-environment node
 */

/**
 * The media sweep, against a real Postgres.
 *
 * Every rule here lives in SQL, triggers and row locks, so a mocked `db.query` would agree with
 * anything. The sweep covers the whole database, not one store, so this suite runs only against a
 * local one and is skipped anywhere else.
 */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'crypto';
import { Client } from 'pg';
import { db } from '@/lib/database/connection';
import { sweepUnusedMedia } from '../cleanup';
import { assertNewMediaStored } from '../references';
import { deleteMedia, mediaUrl, storeMedia } from '../store';

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);
const suite = isLocal ? describe : describe.skip;

const ownerId = randomUUID();
const storeId = randomUUID();
const otherStoreId = randomUUID();

/** A distinct, valid 1x1 image: a GIF header followed by random bytes. */
function gif(): Buffer {
  return Buffer.concat([Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), Buffer.from(randomUUID())]);
}

/** Upload an image as the route does and return its id. */
async function upload(bytes = gif()): Promise<string> {
  const { media } = await storeMedia(storeId, new File([new Uint8Array(bytes)], 'x.gif'), ownerId);
  return media.id as string;
}

/** Pretend a sweep found this image unused some days ago. */
async function markUnused(id: string, daysAgo: number): Promise<void> {
  await db.query(
    'UPDATE product_media SET unreferenced_since = NOW() - make_interval(days => $2::int) WHERE id = $1',
    [id, daysAgo]
  );
}

/** Whether the image is stored, and when it was marked. */
async function state(id: string): Promise<'gone' | 'marked' | 'in use'> {
  const { rows } = await db.query<{ unreferenced_since: Date | null }>(
    'SELECT unreferenced_since FROM product_media WHERE id = $1',
    [id]
  );
  if (rows.length === 0) return 'gone';
  return rows[0].unreferenced_since ? 'marked' : 'in use';
}

/** Create a product showing the given images. */
async function product(images: string[], store = storeId): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, featured_image_url, gallery_images)
     VALUES ($1, $2, 'Fixture', $2, 1, $3, $4) RETURNING id`,
    [store, randomUUID(), images[0] ?? null, images]
  );
  return rows[0].id;
}

suite('media sweep', () => {
  beforeAll(async () => {
    await db.query(
      `INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'Media', 'Sweep')`,
      [ownerId, `media-${ownerId}@example.test`]
    );
    await db.query(
      /* Demo stores, so they stay out of the platform totals another suite checks in parallel. */
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo)
       VALUES ($1::uuid, $3, 'Media A', 'media-' || $1::text, TRUE),
              ($2::uuid, $3, 'Media B', 'media-' || $2::text, TRUE)`,
      [storeId, otherStoreId, ownerId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM order_items WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM orders WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM blog_posts WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [[storeId, otherStoreId]]);
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  it('marks an abandoned upload first and deletes it only after the grace period', async () => {
    const id = await upload();
    await sweepUnusedMedia();
    expect(await state(id)).toBe('marked');

    await markUnused(id, 6);
    await sweepUnusedMedia();
    expect(await state(id)).toBe('marked');

    await markUnused(id, 8);
    const result = await sweepUnusedMedia();
    expect(await state(id)).toBe('gone');
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(result.freedBytes).toBeGreaterThan(0);
  });

  it('cleans up after an image is removed from a product, and after a product is deleted', async () => {
    const [removed, kept] = [await upload(), await upload()];
    const productId = await product([mediaUrl(removed), mediaUrl(kept)]);
    await db.query(
      'UPDATE products SET gallery_images = $2, featured_image_url = $3 WHERE id = $1',
      [productId, [mediaUrl(kept)], mediaUrl(kept)]
    );
    await sweepUnusedMedia();
    expect(await state(removed)).toBe('marked');
    expect(await state(kept)).toBe('in use');

    await db.query('DELETE FROM products WHERE id = $1', [productId]);
    await markUnused(removed, 8);
    await sweepUnusedMedia();
    expect(await state(removed)).toBe('gone');
    expect(await state(kept)).toBe('marked');
  });

  it('keeps an image another product still shows, in this store or another', async () => {
    const [shared, borrowed] = [await upload(), await upload()];
    const first = await product([mediaUrl(shared)]);
    await product([mediaUrl(shared)]);
    await product([`https://rebelshops.com${mediaUrl(borrowed)}`], otherStoreId);
    await db.query('DELETE FROM products WHERE id = $1', [first]);
    await markUnused(shared, 30);
    await markUnused(borrowed, 30);

    await sweepUnusedMedia();
    expect(await state(shared)).toBe('in use');
    expect(await state(borrowed)).toBe('in use');
  });

  /** One way each kind of record can hold an image. */
  const holders: Record<string, (id: string) => Promise<unknown>> = {
    'a variant': async (id) => {
      const productId = await product([]);
      const changed = await db.query(
        'UPDATE product_variants SET image_media_id = $1 WHERE product_id = $2',
        [id, productId]
      );
      expect(changed.rowCount).toBe(1);
    },
    'an option value': async (id) => {
      const productId = await product([]);
      await db.query(
        `WITH o AS (INSERT INTO product_options (store_id, product_id, name, position)
                    VALUES ($1, $2, 'Colour', 1) RETURNING id)
         INSERT INTO product_option_values (store_id, option_id, value, position)
         SELECT $1, id, $3, 1 FROM o`,
        [storeId, productId, mediaUrl(id)]
      );
    },
    'a blog post body': (id) =>
      db.query(
        `INSERT INTO blog_posts (store_id, title, slug, content) VALUES ($1, 'T', $2, $3)`,
        [storeId, randomUUID(), `![photo](${mediaUrl(id)})`]
      ),
    'a blog featured image': (id) =>
      db.query(
        `INSERT INTO blog_posts (store_id, title, slug, content, featured_image_url)
         VALUES ($1, 'T', $2, 'x', $3)`,
        [storeId, randomUUID(), mediaUrl(id)]
      ),
    'a draft theme': (id) =>
      db.query(
        `INSERT INTO storefront_themes (store_id, status, sections) VALUES ($1, 'draft', $2)`,
        [storeId, JSON.stringify([{ settings: { nested: { image: mediaUrl(id) } } }])]
      ),
    'a store page': (id) =>
      db.query(
        `INSERT INTO store_pages (store_id, slug, title, status, sections) VALUES ($1, $2, 'T', 'draft', $3)`,
        [storeId, `p-${randomUUID().slice(0, 8)}`, JSON.stringify([{ image: mediaUrl(id) }])]
      ),
    'a category': (id) =>
      db.query(`INSERT INTO categories (store_id, name, slug, image_url) VALUES ($1, 'C', $2, $3)`, [
        storeId,
        randomUUID(),
        mediaUrl(id)
      ]),
    'the store logo': (id) =>
      db.query('UPDATE stores SET logo_url = $2 WHERE id = $1', [storeId, mediaUrl(id)]),
    'a past order': async (id) => {
      const productId = await product([]);
      const orderId = randomUUID();
      await db.query(
        `INSERT INTO orders (id, store_id, order_number, customer_email, customer_first_name,
           customer_last_name, shipping_first_name, shipping_last_name, shipping_address_line1,
           shipping_city, shipping_state, shipping_postal_code, subtotal, total_amount)
         VALUES ($1, $2, $3, 'a@example.test', 'A', 'B', 'A', 'B', '1 St', 'X', 'TX', '1', 1, 1)`,
        [orderId, storeId, orderId.slice(0, 20)]
      );
      await db.query(
        `INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name,
           product_image_url, unit_price, quantity, total_price)
         VALUES ($1, $2, $3, 'S', 'N', $4, 1, 1, 1)`,
        [storeId, orderId, productId, mediaUrl(id)]
      );
    }
  };

  it.each(Object.keys(holders))('keeps an image used only by %s', async (kind) => {
    const id = await upload();
    await holders[kind](id);
    await markUnused(id, 30);
    /* The direct delete has to agree, even while the image still carries an old mark. */
    await expect(deleteMedia(storeId, id)).rejects.toMatchObject({ status: 409 });
    await sweepUnusedMedia();
    expect(await state(id)).toBe('in use');
  });

  it('deletes directly only what is unused, and only for the store that owns it', async () => {
    const id = await upload();
    const productId = await product([mediaUrl(id)]);
    await expect(deleteMedia(storeId, id)).rejects.toMatchObject({ status: 409 });
    const { rows } = await db.query('SELECT gallery_images FROM products WHERE id = $1', [productId]);
    expect(rows[0].gallery_images).toEqual([mediaUrl(id)]);

    await db.query('DELETE FROM products WHERE id = $1', [productId]);
    expect(await deleteMedia(otherStoreId, id)).toBe(false);
    expect(await state(id)).toBe('in use');
    expect(await deleteMedia(storeId, id)).toBe(true);
    expect(await state(id)).toBe('gone');
  });

  it('restarts the grace period when an image is used or uploaded again', async () => {
    const bytes = gif();
    const uploadedAgain = await upload(bytes);
    await markUnused(uploadedAgain, 30);
    expect(await upload(bytes)).toBe(uploadedAgain);
    expect(await state(uploadedAgain)).toBe('in use');

    const usedAgain = await upload();
    await markUnused(usedAgain, 30);
    const productId = await product([mediaUrl(usedAgain)]);
    await db.query('DELETE FROM products WHERE id = $1', [productId]);
    await sweepUnusedMedia();
    expect(await state(usedAgain)).toBe('marked');
  });

  it('does not treat a rolled-back save as a use', async () => {
    const id = await upload();
    await markUnused(id, 8);
    await db
      .transaction(async (tx) => {
        await tx.query(
          `INSERT INTO products (store_id, sku, name, slug, base_price, featured_image_url)
           VALUES ($1, $2, 'F', $2, 1, $3)`,
          [storeId, randomUUID(), mediaUrl(id)]
        );
        throw new Error('save failed');
      })
      .catch(() => undefined);
    await sweepUnusedMedia();
    expect(await state(id)).toBe('gone');
  });

  describe('racing a save', () => {
    const save = `INSERT INTO products (store_id, sku, name, slug, base_price, featured_image_url)
                  VALUES ($1, $2, 'F', $2, 1, $3)`;
    let other: Client;

    beforeEach(async () => {
      other = new Client({ connectionString: url });
      await other.connect();
    });
    afterEach(() => other.end());

    it('leaves alone an image a save has claimed but not committed', async () => {
      const id = await upload();
      await db.query('UPDATE product_media SET unreferenced_since = NULL WHERE id = $1', [id]);
      await other.query('BEGIN');
      await other.query(save, [storeId, randomUUID(), mediaUrl(id)]);
      // Marked by a sweep that cannot see the open transaction; KEY SHARE does not block a mark.
      await markUnused(id, 30);

      await sweepUnusedMedia();
      expect(await state(id)).toBe('marked');
      await other.query('COMMIT');
      await sweepUnusedMedia();
      expect(await state(id)).toBe('in use');
    });

    it('makes a direct delete wait for a save in progress, then refuse', async () => {
      const id = await upload();
      await other.query('BEGIN');
      await other.query(save, [storeId, randomUUID(), mediaUrl(id)]);
      const outcome = expect(deleteMedia(storeId, id)).rejects.toMatchObject({ status: 409 });
      await new Promise((resolve) => setTimeout(resolve, 100));
      await other.query('COMMIT');
      await outcome;
      expect(await state(id)).toBe('in use');
    });

    it('makes a save wait for a delete, then tells it the image is gone', async () => {
      const id = await upload();
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM product_media WHERE id = $1 FOR UPDATE', [id]);
      await other.query('DELETE FROM product_media WHERE id = $1', [id]);

      const saving = db.transaction(async (tx) => {
        await tx.query(save, [storeId, randomUUID(), mediaUrl(id)]);
        await assertNewMediaStored(tx, [], [mediaUrl(id)]);
      });
      const outcome = expect(saving).rejects.toMatchObject({ status: 422 });
      await new Promise((resolve) => setTimeout(resolve, 100));
      await other.query('COMMIT');
      await outcome;
    });

    it('stores the file afresh when it is uploaded during its own delete', async () => {
      const bytes = gif();
      const id = await upload(bytes);
      await other.query('BEGIN');
      await other.query('DELETE FROM product_media WHERE id = $1', [id]);
      const uploading = upload(bytes);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await other.query('COMMIT');

      const fresh = await uploading;
      expect(fresh).not.toBe(id);
      expect(await state(fresh)).toBe('in use');
    });
  });

  it('lets a save through when the missing image was already on the record', async () => {
    const broken = mediaUrl(randomUUID());
    await db.transaction((tx) => assertNewMediaStored(tx, [broken], [broken, 'https://x.test/a.png']));
  });
});
