/**
 * @jest-environment node
 */

/** Syncs that run a page per job: starting again after a failure, and what they find wrong with SKUs. */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'node:crypto';

import { db } from '@/lib/database/connection';
import { jobQueueService } from '@/lib/services/jobQueueService';

import { saveCredentials } from '../credentials';
import { runManualSync } from '../manualSync';
import { CATALOGUE_CAP } from '../skuWarnings';
import { PAGE_SIZE } from '../sync';
import { enqueueStoreSync } from '../syncOrchestrator';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const suite = isLocal ? describe : describe.skip;
const ownerId = randomUUID();
const realFetch = global.fetch;
let storeId: string;
/** The account's products. */
let listed: { product_id: number; sku: string; name: string; active: boolean }[];
/** Pages of the product list to refuse. */
let refused: Set<number>;

const row = async <T extends Record<string, unknown>>(sql: string, values: unknown[] = [storeId]) =>
  (await db.query<T>(sql, values)).rows;
const drain = () => jobQueueService.processJobs({ storeId, maxPasses: 10 });
const runs = () => row<{ status: string; catalogue: unknown }>(
  `SELECT status, catalogue FROM sync_runs WHERE store_id = $1 AND operation = 'products' ORDER BY started_at`);
const jobs = () => row<{ status: string }>(
  `SELECT status FROM job_queue WHERE store_id = $1 ORDER BY created_at`);
const stored = async () => (await row<{ sku_warnings: { total: number; items: { kind: string; sku: string }[] } | null; sku_warnings_at: Date | null }>(
  `SELECT sku_warnings, sku_warnings_at FROM store_integrations WHERE store_id = $1 AND integration_type = 'shipstation'`))[0];
const product = (product_id: number, sku: string) => ({ product_id, sku, name: sku, active: true });
/** Enough unremarkable products to push what follows onto the next page. */
const filler = (count: number, from = 5000) => Array.from({ length: count }, (_, at) => product(from + at, `FILL-${from + at}`));

suite('a queued ShipStation sync', () => {
  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'Q', 'Q')`, [
      ownerId, `queued-${ownerId}@example.test`]);
  });

  beforeEach(async () => {
    for (const method of ['log', 'info', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
    storeId = randomUUID();
    listed = [];
    refused = new Set();
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_demo)
       VALUES ($1, $2, 'Queued', $3, TRUE, TRUE)`, [storeId, ownerId, `queued-${storeId}`]);
    await saveCredentials({ storeId, apiKey: 'fake-key-for-tests', isActive: true });
    global.fetch = (async (input: string) => {
      const url = new URL(input);
      const page = Number(url.searchParams.get('page') ?? 1);
      if (url.pathname !== '/v2/products') return Response.json({});
      if (refused.has(page)) return Response.json({ message: 'no' }, { status: 401 });
      return Response.json({ products: listed.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) });
    }) as unknown as typeof fetch;
  });

  afterEach(async () => {
    await db.query('DELETE FROM job_queue WHERE store_id = $1', [storeId]);
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    global.fetch = realFetch;
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  it('can be started again straight after a page failed', async () => {
    refused.add(1);
    await enqueueStoreSync(storeId, ['products']);
    await jobQueueService.processJobs({ storeId });
    /* The run is over, and its job is waiting to try a page it will skip. */
    expect((await runs()).map((run) => run.status)).toEqual(['failed']);
    expect(await jobs()).toEqual([{ status: 'retrying' }]);

    refused.clear();
    listed = [product(1, 'AGAIN')];
    expect(await enqueueStoreSync(storeId, ['products'])).toMatchObject({ enqueued: 1 });
    await drain();
    expect((await runs()).map((run) => run.status)).toEqual(['failed', 'completed']);
    expect(await row('SELECT sku FROM products WHERE store_id = $1')).toEqual([{ sku: 'AGAIN' }]);
  });

  it('leaves alone a job that is running, one whose run is open, and another store’s', async () => {
    const otherStore = randomUUID();
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_demo)
       VALUES ($1, $2, 'Other', $3, TRUE, TRUE)`, [otherStore, ownerId, `queued-${otherStore}`]);
    try {
      for (const id of [storeId, otherStore]) await enqueueStoreSync(id, ['products', 'inventory']);
      await db.query(`UPDATE sync_runs SET status = 'failed' WHERE operation = 'products' AND store_id = ANY($1::uuid[])`, [
        [storeId, otherStore]]);
      await db.query(
        `UPDATE job_queue SET status = 'processing', started_at = NOW() WHERE store_id = $1 AND payload->>'operation' = 'products'`, [storeId]);

      await enqueueStoreSync(storeId, ['warehouses']);

      const left = `SELECT payload->>'operation' AS operation, status FROM job_queue WHERE store_id = $1 ORDER BY 1`;
      expect(await row(left)).toEqual([
        { operation: 'inventory', status: 'pending' },
        { operation: 'products', status: 'processing' },
        { operation: 'warehouses', status: 'pending' }
      ]);
      expect(await row(left, [otherStore])).toEqual([
        { operation: 'inventory', status: 'pending' }, { operation: 'products', status: 'pending' }
      ]);
    } finally {
      await db.query('DELETE FROM job_queue WHERE store_id = $1', [otherStore]);
      await db.query('DELETE FROM stores WHERE id = $1', [otherStore]);
    }
  });

  it('keeps what it found wrong, judged by the whole list, and lets go of the list', async () => {
    /* The two halves of a duplicate are a page apart, so neither page could name it alone. */
    listed = [product(1, 'HAT'), ...filler(PAGE_SIZE - 1), product(2, 'HAT')];
    await enqueueStoreSync(storeId, ['products']);
    await jobQueueService.processJobs({ storeId, maxPasses: 1 });
    expect((await runs())[0].catalogue).toMatchObject({ records: expect.arrayContaining([['1', 'HAT']]) });

    await drain();
    expect((await stored()).sku_warnings).toEqual({
      total: 1,
      items: [{ kind: 'duplicate', sku: 'HAT', message: expect.stringContaining('ShipStation has 2 products with SKU HAT (IDs 1, 2)') }]
    });
    expect(await runs()).toEqual([{ status: 'completed', catalogue: null }]);

    /* Put right in ShipStation, so the next full read clears it. */
    listed.pop();
    await enqueueStoreSync(storeId, ['products']);
    await drain();
    expect((await stored()).sku_warnings).toEqual({ total: 0, items: [] });
  });

  it('does not let a read that failed part way replace the last judgement', async () => {
    listed = [product(1, 'HAT'), product(2, 'HAT')];
    await enqueueStoreSync(storeId, ['products']);
    await drain();
    const before = await stored();
    expect(before.sku_warnings?.total).toBe(1);

    listed = [product(1, 'HAT'), ...filler(PAGE_SIZE)];
    refused.add(2);
    await enqueueStoreSync(storeId, ['products']);
    await drain();
    expect((await runs()).at(-1)).toEqual({ status: 'failed', catalogue: null });
    expect(await stored()).toEqual(before);

    /* The admin's Sync button stops the same way. */
    expect((await runManualSync(storeId, { operations: ['products'] })).success).toBe(false);
    expect(await stored()).toEqual(before);
  });

  it('stores what the Sync button found, unless it ran out of time', async () => {
    listed = [product(1, 'HAT'), product(2, 'HAT')];
    await runManualSync(storeId, { operations: ['products'], budgetMs: -1 });
    expect((await stored()).sku_warnings).toBeNull();
    await runManualSync(storeId, { operations: ['products'] });
    expect((await stored()).sku_warnings?.items).toEqual([expect.objectContaining({ kind: 'duplicate', sku: 'HAT' })]);
  });

  it('stops collecting past the cap and judges nothing, but still syncs', async () => {
    listed = [product(1, 'HAT'), product(2, 'HAT'), ...filler(PAGE_SIZE)];
    await enqueueStoreSync(storeId, ['products']);
    /* A run that has already read a full catalogue, rather than twenty thousand products. */
    await db.query(
      `UPDATE sync_runs SET last_page_completed = 1,
              catalogue = jsonb_build_object('records', (SELECT jsonb_agg(jsonb_build_array(n::text, n::text)) FROM generate_series(1, $2::int) n),
                                             'conflicts', '[]'::jsonb)
        WHERE store_id = $1`, [storeId, CATALOGUE_CAP]);
    await db.query(
      `UPDATE job_queue SET payload = payload || '{"page": 2}' WHERE store_id = $1`, [storeId]);
    await drain();
    expect(await runs()).toEqual([{ status: 'completed', catalogue: null }]);
    expect((await stored()).sku_warnings).toBeNull();
  });

  it('judges nothing when the start of the list was never collected', async () => {
    listed = [product(1, 'HAT'), ...filler(PAGE_SIZE - 1), product(2, 'HAT')];
    await enqueueStoreSync(storeId, ['products']);
    await jobQueueService.processJobs({ storeId, maxPasses: 1 });
    /* As left by a run that was already going when this shipped. */
    await db.query('UPDATE sync_runs SET catalogue = NULL WHERE store_id = $1', [storeId]);
    await drain();
    expect((await runs())[0].status).toBe('completed');
    expect((await stored()).sku_warnings).toBeNull();
  });
});
