/**
 * @jest-environment node
 */

/** Starting a sync and following it, on a real Postgres with ShipStation at the other end of a fake network. */

jest.unmock('@/lib/database/connection');
/* It hands work to Next.js to run after a response, and there is no request here. */
jest.mock('../../../services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { db } from '@/lib/database/connection';
import { withConnections } from '@/lib/database/test-support/connections';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import { jobQueueService } from '@/lib/services/jobQueueService';
import { recordSyncStatus, saveCredentials } from '@/lib/shipstation/credentials';
import { runManualSync } from '@/lib/shipstation/manualSync';
import { CATALOGUE_CAP, storeSkuWarnings } from '@/lib/shipstation/skuWarnings';
import { enqueueStoreSync } from '@/lib/shipstation/syncOrchestrator';
import type { ToolContext } from '../../types';
import { ToolError } from '../../types';
import { syncTools } from '../sync';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const KEY = 'live-key-nobody-may-see-4242';
const FIX_AT = 'https://shop.example.test/admin/integrations';
const realFetch = global.fetch;
const drain = jest.mocked(scheduleStoreDrain);
let storeId: string;
/** What ShipStation answers, by path. Anything not listed is an empty page. */
let answers: Record<string, () => Response | Promise<Response>>;

interface Part {
  part: string;
  state: string;
  pages_read: number | null;
  records: number | null;
  added: number | null;
  updated: number | null;
  last_ended_at: string | null;
  problem: string | null;
}
interface Status {
  connection: { state: string; message: string; fix_at: string | null };
  running: boolean;
  summary: string;
  parts: Part[];
  skus: {
    checked_at: string | null;
    need_attention: number;
    note: string | null;
    items: { sku: string; what_is_wrong: string; stock: string; what_to_do: string }[];
  };
}
interface Started {
  started: boolean;
  already_running: boolean;
}

/** Run a tool as the server does: its input and its output both go through its schemas. */
async function run<T>(name: string, id = storeId): Promise<T> {
  const tool = syncTools.find((candidate) => candidate.name === name)!;
  const store = { id, slug: 'mine', name: 'Mine', currency: 'USD' };
  const context: ToolContext = {
    principal: {
      kind: 'mcp', connectionId: randomUUID(), userId: ownerId, clientId: 'test', clientName: 'Test',
      scopes: new Set(['products:read', 'sync:run']), stores: [store],
    },
    store,
    origin: 'https://shop.example.test',
  };
  const { data } = await tool.run(context, tool.input.strict().parse({}));
  return tool.output.strict().parse(data) as T;
}
const status = (id?: string) => run<Status>('get_sync_status', id);
const start = (id?: string) => run<Started>('start_sync', id);
const part = async (name: string) => (await status()).parts.find((candidate) => candidate.part === name)!;

const work = (passes?: number) => jobQueueService.processJobs({ storeId, maxPasses: passes ?? 10 });
const queuedJobs = async () => (await db.query<{ count: number }>(
  `SELECT COUNT(*)::int AS count FROM job_queue
    WHERE store_id = $1 AND status IN ('pending', 'retrying', 'processing')`, [storeId])).rows[0].count;
const runs = async () => (await db.query<{ count: number }>(
  'SELECT COUNT(*)::int AS count FROM sync_runs WHERE store_id = $1', [storeId])).rows[0].count;
const connect = (over: { isActive?: boolean } = {}) =>
  saveCredentials({ storeId, apiKey: KEY, isActive: true, ...over });
/** A page of products with more to come after it. */
const aFullPage = () => Response.json({
  products: Array.from({ length: 100 }, (_, at) => ({ product_id: at + 1, sku: `P-${at}`, name: 'P', active: true })),
});
const refuse = () => Response.json({ message: `Bad key ${KEY}` }, { status: 401 });

async function addStore(id: string): Promise<void> {
  await db.query(
    `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_demo)
     VALUES ($1, $2, 'Sync', $3, TRUE, TRUE)`, [id, ownerId, `sync-${id}`]);
}

(isLocal ? describe : describe.skip)('the sync tools', () => {
  beforeAll(async () => {
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `sync-${ownerId}@example.test`, 'S']);
  });

  beforeEach(async () => {
    for (const method of ['log', 'info', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
    drain.mockClear();
    storeId = randomUUID();
    await addStore(storeId);
    answers = {
      '/v2/products': () => Response.json({ products: [
        { product_id: 1, sku: 'TEE', name: 'Tee', active: true }, { product_id: 2, sku: 'MUG', name: 'Mug', active: true },
      ] }),
    };
    global.fetch = (async (input: string) => (answers[new URL(input).pathname] ?? (() => Response.json({})))()) as unknown as typeof fetch;
  });

  afterEach(async () => {
    await db.query('DELETE FROM job_queue WHERE store_id IN (SELECT id FROM stores WHERE owner_id = $1)', [ownerId]);
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    global.fetch = realFetch;
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  describe('starting one', () => {
    it('queues every part and returns before anything is synced', async () => {
      await connect();
      /* The drain runs on other connections, so it finds nothing if it is asked for before the jobs are committed. */
      let waiting: Promise<number> | undefined;
      drain.mockImplementationOnce(() => { waiting = queuedJobs(); });
      expect(await start()).toMatchObject({ started: true, already_running: false });
      expect(drain).toHaveBeenCalledWith(storeId);
      expect(await waiting).toBe(6);
      expect(await part('products')).toMatchObject({ state: 'waiting', records: 0 });

      await work();
      expect((await db.query('SELECT 1 FROM products WHERE store_id = $1', [storeId])).rowCount).toBe(2);
      expect(await status()).toMatchObject({ running: false, summary: 'Every part of the last sync finished.' });
      expect(await part('products')).toMatchObject({ state: 'done', records: 2, added: 2, updated: 0, problem: null });
    });

    it('starts nothing while one is running', async () => {
      await connect();
      await start();
      const before = [await runs(), await queuedJobs()];
      expect(await start()).toMatchObject({ started: false, already_running: true });
      expect([await runs(), await queuedJobs()]).toEqual(before);
    });

    it('starts one, however many ask at the same moment', async () => {
      await connect();
      const asking = 8;
      /* Opening a connection takes long enough to put them out of step. */
      await Promise.all(Array.from({ length: asking }, () => db.query('SELECT pg_sleep(0.05)')));
      /* Nobody hears back until all have asked, so all are past the first look at what is running. */
      let asked = 0;
      let release = () => {};
      const allAsked = new Promise<void>((resolve) => { release = resolve; });
      answers['/v2/warehouses'] = async () => {
        if (++asked === asking) release();
        await allAsked;
        return Response.json({ warehouses: [] });
      };
      const results = await Promise.all(Array.from({ length: asking }, () => start()));
      expect(results.filter(({ started }) => started)).toHaveLength(1);
      expect([await runs(), await queuedJobs()]).toEqual([6, 6]);
    });

    it.each([[8, 5], [2, 1]])('starts for %d stores at once on %d connections', async (stores, connections) => {
      const ids = Array.from({ length: stores }, () => randomUUID());
      for (const id of ids) {
        await addStore(id);
        await saveCredentials({ storeId: id, apiKey: KEY, isActive: true });
      }
      const results = await withConnections(connections, () => Promise.all(ids.map((id) => start(id))));
      expect(results.map(({ started }) => started)).toEqual(ids.map(() => true));
      const { rows } = await db.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM job_queue WHERE store_id = ANY($1::uuid[]) GROUP BY store_id', [ids]);
      expect(rows.map(({ count }) => count)).toEqual(ids.map(() => 6));
    });

    it('notices one that began while it was asking ShipStation', async () => {
      await connect();
      answers['/v2/products'] = aFullPage;
      answers['/v2/warehouses'] = async () => {
        delete answers['/v2/warehouses'];
        await enqueueStoreSync(storeId);
        /* Only products has more to read, so the queue would take the finished parts again. */
        await work(1);
        return Response.json({ warehouses: [] });
      };
      expect(await start()).toMatchObject({ started: false, already_running: true });
      expect([await runs(), await queuedJobs()]).toEqual([6, 1]);
    });

    it('waits for the admin’s Sync button too', async () => {
      await connect();
      await recordSyncStatus(storeId, 'running');
      expect(await start()).toMatchObject({ started: false, already_running: true });
      expect(await status()).toMatchObject({ running: true, summary: expect.stringContaining('Sync button') });

      /* One that was cut off does not block forever. Without its triggers, or one would put the time back to now. */
      await db.transaction(async (client) => {
        await client.query('SET LOCAL session_replication_role = replica');
        await client.query(`UPDATE store_integrations SET updated_at = LOCALTIMESTAMP - INTERVAL '6 minutes' WHERE store_id = $1`, [storeId]);
      });
      expect(await start()).toMatchObject({ started: true });
    });

    it('is not held up by a check for tracking', async () => {
      await connect();
      await enqueueStoreSync(storeId, ['shipments']);
      expect(await start()).toMatchObject({ started: true });
      expect(await queuedJobs()).toBe(6);
    });

    it.each([
      ['not connected', async () => {}, 'ShipStation is not connected. Connect it at'],
      ['switched off', () => connect({ isActive: false }), 'switched off'],
      ['a key ShipStation refuses', async () => { await connect(); answers['/v2/warehouses'] = refuse; }, 'refused the saved API key'],
      ['a sign-in that has ended', async () => {
        await saveCredentials({ storeId, isActive: true, oauth: { accessToken: 'a', refreshToken: 'r', expiresAt: null, clientId: 'c' } });
        await db.query('UPDATE store_integrations SET oauth_rejected_at = now() WHERE store_id = $1', [storeId]);
      }, 'signed this store out'],
    ])('says where to put it right: %s', async (_, arrange, reason) => {
      await arrange();
      const error = await start().then(() => null, (thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(ToolError);
      expect((error as Error).message).toContain(reason);
      expect((error as Error).message).toContain(FIX_AT);
      expect((error as Error).message).not.toContain(KEY);
      expect([await runs(), await queuedJobs(), drain.mock.calls.length]).toEqual([0, 0, 0]);
    });

    it('does not blame the key when ShipStation is down', async () => {
      await connect();
      answers['/v2/warehouses'] = () => new Response('', { status: 503 });
      await expect(start()).rejects.toThrow('not answering, so nothing was started');
      expect(await runs()).toBe(0);
    });

    it('does not send the merchant to reconnect when the server is at fault', async () => {
      await connect();
      const key = process.env.SHIPSTATION_ENCRYPTION_KEY;
      delete process.env.SHIPSTATION_ENCRYPTION_KEY;
      try {
        await expect(start()).rejects.toThrow(/on our side/);
      } finally {
        process.env.SHIPSTATION_ENCRYPTION_KEY = key;
      }
    });
  });

  describe('following one', () => {
    it('knows nothing of a store that never connected', async () => {
      const answer = await status();
      expect(answer).toMatchObject({
        connection: { state: 'not_connected', fix_at: FIX_AT },
        running: false,
        summary: 'Nothing has been synced yet.',
        skus: { checked_at: null, need_attention: 0, items: [] },
      });
      expect(answer.parts.map(({ state }) => state)).toEqual(Array(6).fill('never'));
      expect(drain).not.toHaveBeenCalled();
    });

    it('moves the work along each time it is asked, and only while there is some', async () => {
      await connect();
      answers['/v2/products'] = aFullPage;
      await enqueueStoreSync(storeId, ['products']);
      await work(1);
      expect(await status()).toMatchObject({ running: true, summary: expect.stringContaining('Being read: products.') });
      expect(await part('products')).toMatchObject({ state: 'running', pages_read: 1, records: 100 });
      expect(drain).toHaveBeenCalledWith(storeId);

      answers['/v2/products'] = () => Response.json({ products: [] });
      await work();
      drain.mockClear();
      expect(await status()).toMatchObject({ running: false });
      expect(drain).not.toHaveBeenCalled();
    });

    it('does not let the parts that finished hide the one that failed', async () => {
      await connect();
      answers['/v2/products'] = () => new Response('', { status: 404 });
      await enqueueStoreSync(storeId);
      await work();
      /* What the store as a whole is marked as, because stock levels finished after products failed. */
      const { rows } = await db.query('SELECT sync_status FROM store_integrations WHERE store_id = $1', [storeId]);
      expect(rows).toEqual([{ sync_status: 'completed' }]);

      expect(await status()).toMatchObject({ connection: { state: 'connected' }, summary: 'Did not finish: products.' });
      expect(await part('products')).toMatchObject({ state: 'failed', problem: expect.stringContaining('does not share its product list') });
      expect(await part('stock levels')).toMatchObject({ state: 'done' });
    });

    it('takes a refusal of everything as a refused key, and one of a single part as that part', async () => {
      await connect();
      const good = answers;
      answers = new Proxy({}, { get: () => refuse });
      await enqueueStoreSync(storeId);
      await work();
      const refused = await status();
      expect(refused.connection).toMatchObject({ state: 'refused', fix_at: FIX_AT });
      expect(JSON.stringify(refused)).not.toContain(KEY);

      answers = { ...good, '/v2/products': refuse };
      await enqueueStoreSync(storeId);
      await work();
      expect((await status()).connection.state).toBe('connected');
    });

    it('never repeats what ShipStation or the server said', async () => {
      await connect();
      await db.query(
        `INSERT INTO sync_runs (store_id, operation, status, error_message, finished_at) VALUES ($1, 'products', 'failed', $2, NOW())`,
        [storeId, `duplicate key value (api_key)=(${KEY})`]);
      expect(await part('products')).toMatchObject({ state: 'failed', problem: 'It stopped on an unexpected error.' });
      expect(JSON.stringify(await status())).not.toContain(KEY);
    });

    it('calls a sync that nothing will finish stopped, not running', async () => {
      await connect();
      await enqueueStoreSync(storeId, ['products']);
      await db.query(`UPDATE job_queue SET status = 'failed' WHERE store_id = $1`, [storeId]);
      await recordSyncStatus(storeId, 'failed');
      expect(await status()).toMatchObject({ running: false, summary: expect.stringContaining('Did not finish: products.') });
      expect(await part('products')).toMatchObject({ state: 'stopped' });
      expect(await start()).toMatchObject({ started: true });
    });

    it('does not call a sync that ran out of time done', async () => {
      await connect();
      await runManualSync(storeId, { operations: ['products'], budgetMs: -1 });
      expect(await part('products')).toMatchObject({ state: 'out_of_time', records: 0 });
      await runManualSync(storeId, { operations: ['products'] });
      expect(await part('products')).toMatchObject({ state: 'done', records: 2, added: null });
    });

    it('explains each SKU problem and what it does to stock', async () => {
      await connect();
      answers['/v2/products'] = () => Response.json({ products: [
        { product_id: 1, sku: 'HAT', name: 'Hat', active: true }, { product_id: 2, sku: 'HAT', name: 'Hat', active: true },
      ] });
      await start();
      await work();
      expect((await status()).skus).toEqual({
        checked_at: expect.any(String),
        need_attention: 1,
        note: null,
        items: [{
          sku: 'HAT',
          what_is_wrong: expect.stringContaining('ShipStation has 2 products with SKU HAT (IDs 1, 2)'),
          stock: 'updating',
          what_to_do: expect.stringContaining('its own SKU'),
        }],
      });
    });

    it('shows a few of many SKUs, and says how many there are', async () => {
      await connect();
      await storeSkuWarnings(storeId, Array.from({ length: 300 }, (_, at) => (
        { kind: 'sku_mismatch' as const, sku: `S-${at}`, message: 'its stock is not updating' })));
      const { skus } = await status();
      expect(skus).toMatchObject({ need_attention: 300, note: 'Showing 25 of 300.' });
      expect(skus.items).toHaveLength(25);
      expect(skus.items[0]).toMatchObject({ sku: 'S-0', stock: 'stopped' });
    });

    it('says when there were too many products to check', async () => {
      await connect();
      await db.query(
        `INSERT INTO sync_runs (store_id, operation, status, records_processed, finished_at) VALUES ($1, 'products', 'completed', $2, NOW())`,
        [storeId, CATALOGUE_CAP + 1]);
      expect((await status()).skus).toMatchObject({ checked_at: null, note: expect.stringMatching(/more than 20,000 products.*not known/) });
    });

    it('sees nothing of another store', async () => {
      const mine = storeId;
      const other = randomUUID();
      await addStore(other);
      await connect();
      await enqueueStoreSync(mine);
      await storeSkuWarnings(mine, [{ kind: 'duplicate', sku: 'MINE', message: 'mine' }]);
      expect(await status(other)).toMatchObject({
        connection: { state: 'not_connected' }, running: false, summary: 'Nothing has been synced yet.', skus: { need_attention: 0 },
      });
      expect(drain).not.toHaveBeenCalled();
      await expect(start(other)).rejects.toThrow(/not connected/);
    });
  });
});
