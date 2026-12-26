/**
 * @jest-environment node
 */

/** What the public blog API will hand to anyone, and what one merchant may spend on AI. */

jest.mock('../../../lib/services/openai', () => ({
  OpenAIService: { getInstance: () => ({ generateWithFunctionCalling: jest.fn(async () => ({ hsCode: '610910', description: 'x', confidence: 90 })) }) },
}));

import { randomUUID } from 'node:crypto';
import { newMerchant, prepareSessions, removeMerchants, requestAs } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { POST as classify } from '../admin/ai/hs-code-generator/route';
import { GET as post } from '../blog/[id]/route';
import { GET as bySlug } from '../blog/by-slug/[storeSlug]/[slug]/route';
import { GET as posts } from '../blog/route';

/** Save a published post. */
async function published(storeId: string, content: string, when = 'now()'): Promise<{ id: string; slug: string }> {
  const { rows } = await db.query<{ id: string; slug: string }>(
    `INSERT INTO blog_posts (store_id, title, slug, content, status, published_at)
     VALUES ($1, 'T', $2, $3, 'published', ${when}) RETURNING id, slug`,
    [storeId, randomUUID(), content]
  );
  return rows[0];
}

beforeAll(prepareSessions);
beforeEach(() => {
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
});
afterAll(async () => {
  await removeMerchants();
  await getPool().end();
});

describe('the public blog API', () => {
  it('strips scripts from posts saved before anything did', async () => {
    const { storeId } = await newMerchant();
    const { id } = await published(storeId, '<p>Hello</p><script>steal()</script>');
    const list = await (await posts(requestAs('GET', `/api/blog?storeId=${storeId}`, ''))).text();
    const one = await (
      await post(requestAs('GET', `/api/blog/${id}?storeId=${storeId}`, ''), { params: Promise.resolve({ id }) })
    ).text();
    for (const body of [list, one]) {
      expect(body).toContain('Hello');
      expect(body).not.toContain('steal');
    }
  });

  it('does not show a post before its date', async () => {
    const { storeId } = await newMerchant();
    const { id, slug } = await published(storeId, '<p>Embargoed</p>', `now() + interval '2 days'`);
    const store = await db.query<{ store_slug: string }>('SELECT store_slug FROM stores WHERE id = $1', [storeId]);
    const storeSlug = store.rows[0].store_slug;
    const answers = [
      await posts(requestAs('GET', `/api/blog?storeId=${storeId}`, '')),
      await post(requestAs('GET', `/api/blog/${id}?storeId=${storeId}`, ''), { params: Promise.resolve({ id }) }),
      await bySlug(requestAs('GET', '/x', ''), { params: Promise.resolve({ storeSlug, slug }) }),
    ];
    for (const answer of answers) expect(await answer.text()).not.toContain('Embargoed');
  });

  it.each([['limit=100000000', 200], ['limit=-5', 200], ['page=0&limit=x', 200]])('answers %s sensibly', async (query, status) => {
    const { storeId } = await newMerchant();
    await published(storeId, '<p>Hi</p>');
    const response = await posts(requestAs('GET', `/api/blog?storeId=${storeId}&${query}`, ''));
    expect(response.status).toBe(status);
    expect((await response.json()).data.limit ?? 100).toBeLessThanOrEqual(100);
  });
});

describe('AI classification', () => {
  const ask = (cookie: string, body: unknown) => classify(requestAs('POST', '/api/admin/ai/hs-code-generator', cookie, body));

  it('does the same product once, however often it is listed', async () => {
    const me = await newMerchant();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO products (store_id, sku, name, slug, base_price) VALUES ($1, 'HS', 'Shirt', 'hs', 1) RETURNING id`, [me.storeId]);
    const answer = await (await ask(me.cookie, { productIds: Array(500).fill(rows[0].id) })).json();
    expect(answer.stats.total).toBe(1);
  });

  it('does not quote the database, and stops an endless caller', async () => {
    const me = await newMerchant();
    const first = await ask(me.cookie, { productIds: ['x'] });
    expect(await first.text()).not.toMatch(/syntax/i);
    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) statuses.push((await ask(me.cookie, { productIds: ['x'] })).status);
    expect(statuses).toContain(429);
  });
});
