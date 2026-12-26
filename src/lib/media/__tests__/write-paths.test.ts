/**
 * @jest-environment node
 */

/**
 * Every way a record can come to show an uploaded image, run through its real route or function
 * against a real Postgres, while the image is being deleted.
 *
 * The guards are row locks and a trigger, so a mocked `db.query` would agree with anything. Local
 * databases only, like the sweep's own suite.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { Client } from 'pg';
import { PUT as putCategory } from '@/app/api/admin/categories/[id]/route';
import { POST as postCategory } from '@/app/api/admin/categories/route';
import { PUT as putProduct } from '@/app/api/admin/products/[productId]/route';
import { POST as importProducts } from '@/app/api/admin/products/import/route';
import { POST as postProduct } from '@/app/api/admin/products/route';
import { PUT as putPost } from '@/app/api/blog/admin/[id]/route';
import { upsertProduct } from '@/app/api/onboarding/_lib/import-writer';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { syncProductsPage } from '@/lib/shipstation/sync';
import { saveDraft } from '@/lib/storefront-theme/db';
import { updatePage } from '@/lib/storefront-theme/pages.db';
import { syncProducts } from '../../../../scripts/sync-products';
import type { Section } from '@/lib/storefront-theme/types';
import { deleteMedia, mediaUrl, storeMedia } from '../store';
import { uniqueGif } from '@/lib/media/test-support/gif';

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);
const ownerId = randomUUID();
const storeId = randomUUID();

const request = (body: unknown, method = 'POST') =>
  new NextRequest('http://localhost:3000/api', {
    method,
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });

/** Store a distinct 1x1 image and return its id. */
async function upload(): Promise<string> {
  const bytes = uniqueGif();
  const { media } = await storeMedia(storeId, new File([bytes], 'a.gif'), ownerId);
  return media.id as string;
}

/** A link to an image that was never stored, which is what a deleted one looks like. */
const deadLink = () => mediaUrl(randomUUID());

/** Insert a product directly, bypassing the guards. */
async function seedProduct(image: string | null, over: { sku?: string; lock?: boolean } = {}) {
  const sku = over.sku ?? randomUUID();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, featured_image_url, field_locks,
                           shipstation_product_id)
     VALUES ($1, $2::text, 'P', $2::text, 1, $3, $4, $2::text) RETURNING id`,
    [storeId, sku, image, over.lock ? ['featured_image_url'] : []]
  );
  return { id: rows[0].id, sku };
}

/** The image a product shows now, or undefined when there is no such product. */
async function imageOf(sku: string): Promise<unknown> {
  const { rows } = await db.query(
    'SELECT featured_image_url FROM products WHERE store_id = $1 AND sku = $2',
    [storeId, sku]
  );
  return rows[0]?.featured_image_url;
}

/** Import a CSV and return its report. */
async function importCsv(rows: string[]) {
  const response = await importProducts(
    request(['Variant SKU,Title,Type,Image Src,Variant Price', ...rows].join('\n'))
  );
  return (await response.json()).data;
}

/** Run one page of the ShipStation sync over a single product. */
const sync = (sku: string, image: string | null, name = 'Synced') =>
  syncProductsPage('key', storeId, 1, {
    fetchImpl: async () =>
      new Response(JSON.stringify({ products: [{ product_id: sku, sku, name, thumbnail_url: image }] }))
  });

/** Run the onboarding import over a single product. */
const onboard = (sku: string, image: string | null, name = 'Onboarded') =>
  upsertProduct({ product_id: sku, sku, name, thumbnail_url: image } as never, storeId, 0);

/** Run the standalone sync script over a single product, with ShipStation replaced. */
async function runScript(sku: string, image: string | null, name = 'Scripted') {
  const products = [{ product_id: sku, sku, name, description: '', thumbnail_url: image }];
  const fetching = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) =>
      Response.json(String(input).includes('/products') ? { products } : { inventory: [] })
    );
  try {
    return await syncProducts('key', storeId);
  } finally {
    fetching.mockRestore();
  }
}

/** What a merchant-facing save did: the message it was refused with, or null. */
type Attach = (image: string) => Promise<string | null>;

/** The error in a response, or null when it succeeded. */
async function refusal(response: Response): Promise<string | null> {
  return response.ok ? null : String((await response.json()).error);
}

/** Saves a person makes, which are refused. */
const merchantSaves: Record<string, Attach> = {
  'a new category': async (image) =>
    refusal(await postCategory(request({ name: randomUUID(), image_url: image }))),
  'a category edit': async (image) => {
    const { rows } = await db.query<{ id: string }>(
      'INSERT INTO categories (store_id, name, slug) VALUES ($1, $2::text, $2::text) RETURNING id',
      [storeId, randomUUID()]
    );
    return refusal(
      await putCategory(request({ image_url: image }, 'PUT'), { params: Promise.resolve({ id: rows[0].id }) })
    );
  },
  'a new product': async (image) =>
    refusal(await postProduct(request({ name: 'New', sku: randomUUID(), featured_image_url: image }))),
  "a new product's gallery": async (image) =>
    refusal(await postProduct(request({ name: 'New', sku: randomUUID(), gallery_images: [image] }))),
  "a product's description": async (image) => {
    const { id } = await seedProduct(null);
    return refusal(
      await putProduct(request({ long_description: `<img src="${image}">` }, 'PUT'), {
        params: Promise.resolve({ productId: id })
      })
    );
  },
  'a CSV row that creates': async (image) => {
    const { results } = await importCsv([`${randomUUID()},New,,${image},5`]);
    return results[0].action === 'error' ? results[0].message : null;
  },
  'a CSV row that updates': async (image) => {
    const { sku } = await seedProduct(null);
    const { results } = await importCsv([`${sku},P,,${image},5`]);
    return results[0].action === 'error' ? results[0].message : null;
  }
};

/** Writes with nobody watching, which carry on without the image. */
const unattendedWrites: Record<
  string,
  (sku: string, image: string | null, name?: string) => Promise<unknown>
> = {
  'the ShipStation sync': sync,
  'the onboarding import': onboard,
  'scripts/sync-products.ts': runScript
};

/** Whether any catalogue record links to the image. */
async function isShown(id: string): Promise<boolean> {
  const { rows } = await db.query(
    'SELECT 1 FROM referenced_media_ids() AS id WHERE id = $1',
    [id]
  );
  return rows.length > 0;
}

(isLocal ? describe : describe.skip)('every path that attaches an image', () => {
  let other: Client;
  let blocker: number;

  beforeAll(async () => {
    (requireAuth as unknown as ReturnType<typeof jest.fn>).mockResolvedValue({ storeId, userId: ownerId });
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'A', 'B')`, [
      ownerId,
      `paths-${ownerId}@example.test`
    ]);
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo)
       VALUES ($1::uuid, $2, 'Paths', 'paths-' || $1::text, TRUE)`,
      [storeId, ownerId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  beforeEach(async () => {
    other = new Client({ connectionString: url });
    await other.connect();
    blocker = (await other.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  });
  afterEach(() => other.end());

  /**
   * Wait until this many connections are held up by `other`, directly or behind one another. Suites
   * share a database, so anybody else's locks must not count.
   */
  async function untilBlocked(count: number, tries = 200): Promise<void> {
    for (; tries > 0; tries--) {
      const { rows } = await db.query<{ n: number }>(
        `WITH RECURSIVE stuck(pid) AS (
           SELECT $1::int
           UNION
           SELECT a.pid FROM pg_stat_activity a JOIN stuck ON stuck.pid = ANY (pg_blocking_pids(a.pid))
         )
         SELECT COUNT(*)::int - 1 AS n FROM stuck`,
        [blocker]
      );
      if (rows[0].n >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Fewer than ${count} connections were ever blocked`);
  }

  /** Start a write while the image's delete is uncommitted, then commit the delete. */
  async function duringDelete<T>(id: string, write: () => Promise<T>): Promise<T> {
    await other.query('BEGIN');
    await other.query('DELETE FROM product_media WHERE id = $1', [id]);
    const writing = write();
    await untilBlocked(1);
    await other.query('COMMIT');
    return writing;
  }

  /** Hold a write open after it has claimed the image, and try to delete the image meanwhile. */
  async function deleteDuring<T>(id: string, write: () => Promise<T>): Promise<T> {
    /* Marked, so that claiming it needs a second lock to wait on. Recently, so that a sweep in another
     * suite leaves it alone. */
    await db.query('UPDATE product_media SET unreferenced_since = NOW() WHERE id = $1', [id]);
    await other.query('BEGIN');
    await other.query('SELECT 1 FROM product_media WHERE id = $1 FOR SHARE', [id]);
    const writing = write();
    await untilBlocked(1);
    const deleting = expect(deleteMedia(storeId, id)).rejects.toMatchObject({ status: 409 });
    await untilBlocked(2);
    await other.query('COMMIT');
    const result = await writing;
    await deleting;
    return result;
  }

  it('times these races by its own lock, not by one another suite holds', async () => {
    const [holder, waiter] = [new Client({ connectionString: url }), new Client({ connectionString: url })];
    await Promise.all([holder.connect(), waiter.connect()]);
    await holder.query('SELECT pg_advisory_lock(46)');
    const waiting = waiter.query('SELECT pg_advisory_lock(46)');
    await expect(untilBlocked(1, 20)).rejects.toThrow('Fewer than 1');
    await holder.end();
    await waiting;
    await waiter.end();
  });

  describe.each(Object.entries(merchantSaves))('%s', (_name, attach) => {
    it('refuses a deleted image and accepts stored and external ones', async () => {
      expect(await attach(deadLink())).toContain('no longer stored');
      expect(await attach(mediaUrl(await upload()))).toBeNull();
      expect(await attach(`https://cdn.example.com${deadLink()}`)).toBeNull();
    });

    it('waits for a delete in progress, then refuses', async () => {
      const id = await upload();
      expect(await duringDelete(id, () => attach(mediaUrl(id)))).toContain('no longer stored');
    });

    it('keeps the image from being deleted once it has claimed it', async () => {
      const id = await upload();
      expect(await deleteDuring(id, () => attach(mediaUrl(id)))).toBeNull();
      expect(await isShown(id)).toBe(true);
    });
  });

  describe.each(Object.entries(unattendedWrites))('%s', (_name, write) => {
    it('keeps the current image when the link it receives is dead, and still updates the rest', async () => {
      for (const current of [mediaUrl(await upload()), 'https://images.example.com/a.png']) {
        const { sku } = await seedProduct(current);
        await write(sku, deadLink(), 'Renamed');
        const { rows } = await db.query('SELECT name FROM products WHERE store_id = $1 AND sku = $2', [storeId, sku]);
        expect(rows[0].name).toBe('Renamed');
        expect(await imageOf(sku)).toBe(current);
      }
    });

    it('creates the product without an image when the link is dead', async () => {
      const sku = randomUUID();
      await write(sku, deadLink());
      expect(await imageOf(sku)).toBeNull();
    });

    it('still takes a new image that is stored or external', async () => {
      const { sku } = await seedProduct('https://images.example.com/old.png');
      const stored = mediaUrl(await upload());
      await write(sku, stored);
      expect(await imageOf(sku)).toBe(stored);
      const external = `https://cdn.example.com${deadLink()}`;
      await write(sku, external);
      expect(await imageOf(sku)).toBe(external);
    });

    it('never replaces an image the merchant chose', async () => {
      const chosen = mediaUrl(await upload());
      const { sku } = await seedProduct(chosen, { lock: true });
      await write(sku, 'https://images.example.com/upstream.png');
      expect(await imageOf(sku)).toBe(chosen);
    });

    it('waits for a delete in progress, then keeps the current image', async () => {
      const id = await upload();
      const { sku } = await seedProduct('https://images.example.com/a.png');
      await duringDelete(id, () => write(sku, mediaUrl(id)));
      expect(await imageOf(sku)).toBe('https://images.example.com/a.png');
    });

    it('keeps the image from being deleted once it has claimed it', async () => {
      const id = await upload();
      const { sku } = await seedProduct(null);
      await deleteDuring(id, () => write(sku, mediaUrl(id)));
      expect(await imageOf(sku)).toBe(mediaUrl(id));
    });
  });

  describe('an image removed and deleted while an older form is being saved', () => {
    const section = (image: string): Section[] =>
      [{ id: 'hero-1', type: 'hero', enabled: true, settings: { image } }] as unknown as Section[];
    const refusedBy = (saving: Promise<unknown>) =>
      saving.then(() => null, (error: Error) => error.message);

    /** A record showing the image, how to strip the image from it, and a save that still sends it. */
    const records: Record<string, (image: string) => Promise<{ strip: string; id: string; save: () => Promise<string | null> }>> = {
      'a product edit': async (image) => {
        const { id } = await seedProduct(image);
        return {
          id,
          strip: 'UPDATE products SET featured_image_url = NULL WHERE id = $1',
          save: async () =>
            refusal(
              await putProduct(request({ featured_image_url: image }, 'PUT'), { params: Promise.resolve({ productId: id }) })
            )
        };
      },
      'a CSV row': async (image) => {
        const { id, sku } = await seedProduct(image);
        return {
          id,
          strip: 'UPDATE products SET featured_image_url = NULL WHERE id = $1',
          save: async () => {
            const { results } = await importCsv([`${sku},P,,${image},5`]);
            return results[0].action === 'error' ? results[0].message : null;
          }
        };
      },
      'a duplicated product': async (image) => {
        const { id, sku } = await seedProduct(image);
        return {
          id,
          strip: 'UPDATE products SET featured_image_url = NULL WHERE id = $1',
          save: async () =>
            refusal(
              await postProduct(
                request({ name: 'Copy', sku: `${sku}-COPY`, unique_sku: true, copy_of: id, featured_image_url: image })
              )
            )
        };
      },
      'a category edit': async (image) => {
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO categories (store_id, name, slug, image_url) VALUES ($1, $2::text, $2::text, $3) RETURNING id`,
          [storeId, randomUUID(), image]
        );
        const { id } = rows[0];
        return {
          id,
          strip: 'UPDATE categories SET image_url = NULL WHERE id = $1',
          save: async () =>
            refusal(await putCategory(request({ image_url: image }, 'PUT'), { params: Promise.resolve({ id }) }))
        };
      },
      'a blog edit': async (image) => {
        const slug = randomUUID();
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO blog_posts (store_id, title, slug, content, featured_image_url)
           VALUES ($1, 'B', $2, 'x', $3) RETURNING id`,
          [storeId, slug, image]
        );
        const { id } = rows[0];
        const body = { title: 'B', slug, content: 'x', status: 'draft', featured_image: image };
        return {
          id,
          strip: 'UPDATE blog_posts SET featured_image_url = NULL WHERE id = $1',
          save: async () => refusal(await putPost(request(body, 'PUT'), { params: Promise.resolve({ id }) }))
        };
      },
      'a theme draft': async (image) => {
        await saveDraft(storeId, undefined, section(image));
        return {
          id: storeId,
          strip: "UPDATE storefront_themes SET sections = '[]' WHERE store_id = $1",
          save: () => refusedBy(saveDraft(storeId, undefined, section(image)))
        };
      },
      'a page edit': async (image) => {
        const slug = randomUUID();
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO store_pages (store_id, slug, status, title, sections)
           VALUES ($1, $2, 'draft', 'P', $3::jsonb) RETURNING id`,
          [storeId, slug, JSON.stringify(section(image))]
        );
        return {
          id: rows[0].id,
          strip: "UPDATE store_pages SET sections = '[]' WHERE id = $1",
          save: () => refusedBy(updatePage(storeId, slug, { sections: section(image) }))
        };
      }
    };

    it.each(Object.entries(records))('is refused by %s', async (_name, setUp) => {
      const id = await upload();
      const record = await setUp(mediaUrl(id));
      await other.query('BEGIN');
      await other.query(record.strip, [record.id]);
      await other.query('DELETE FROM product_media WHERE id = $1', [id]);
      const saving = record.save();
      await untilBlocked(1);
      await other.query('COMMIT');
      expect(await saving).toContain('no longer stored');
      expect(await isShown(id)).toBe(false);
    });
  });

  describe('a broken link the record already had', () => {
    it('does not block a product, category or CSV edit', async () => {
      const image = deadLink();
      const { id, sku } = await seedProduct(image);
      const edit = { name: 'Renamed', featured_image_url: image };
      expect(
        await refusal(await putProduct(request(edit, 'PUT'), { params: Promise.resolve({ productId: id }) }))
      ).toBeNull();
      expect((await importCsv([`${sku},Again,,${image},9`])).summary).toMatchObject({ updated: 1, failed: 0 });

      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO categories (store_id, name, slug, image_url) VALUES ($1, $2::text, $2::text, $3) RETURNING id`,
        [storeId, randomUUID(), image]
      );
      const renamed = request({ name: randomUUID(), image_url: image }, 'PUT');
      expect(await refusal(await putCategory(renamed, { params: Promise.resolve({ id: rows[0].id }) }))).toBeNull();
    });

    it('does not block duplicating the product, but only from the original that has it', async () => {
      const image = deadLink();
      const { id, sku } = await seedProduct(image);
      const copy = { name: 'Copy', sku: `${sku}-COPY`, unique_sku: true, featured_image_url: image };
      expect(await refusal(await postProduct(request({ ...copy, copy_of: id })))).toBeNull();
      expect(await refusal(await postProduct(request({ ...copy, copy_of: randomUUID() })))).toContain('no longer stored');
    });
  });

  it('fails only the CSV row with the dead image, and keeps the category later rows share', async () => {
    const type = `Type ${randomUUID()}`;
    const [bad, good] = [randomUUID(), randomUUID()];
    const report = await importCsv([`${bad},Bad,${type},${deadLink()},5`, `${good},Good,${type},,5`]);
    expect(report.summary).toMatchObject({ created: 1, failed: 1 });
    expect(await imageOf(bad)).toBeUndefined();
    expect(await imageOf(good)).toBeNull();
  });
});
