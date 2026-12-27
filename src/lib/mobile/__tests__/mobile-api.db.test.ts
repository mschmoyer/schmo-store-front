/**
 * @jest-environment node
 */

/** The phone app's API against a real Postgres: signing in, choosing a store, stock, and alerts. */

jest.unmock('@/lib/database/connection');
jest.mock('../../services/afterResponse', () => ({ scheduleStoreDrain: jest.fn(), scheduleStoreRefresh: jest.fn() }));

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET as orders } from '@/app/api/admin/orders/route';
import { PUT as setVisibility } from '@/app/api/admin/store/visibility/route';
import { GET as authorize } from '@/app/api/auth/mobile/authorize/route';
import { POST as redeem } from '@/app/api/auth/mobile/token/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { PUT as putAlerts } from '@/app/api/mobile/alerts/route';
import { POST as postDevice } from '@/app/api/mobile/device/route';
import { GET as home } from '@/app/api/mobile/home/route';
import { GET as products } from '@/app/api/mobile/products/route';
import { GET as product } from '@/app/api/mobile/products/[id]/route';
import { GET as stores } from '@/app/api/mobile/stores/route';
import { newMerchant, prepareSessions, removeMerchants, requestAs, type TestMerchant } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { postMovement } from '@/lib/inventory/ledger';
import { findStockVariant } from '@/lib/inventory/variantRows';
import { alertIfNotSent, processOrderAlertJob, type OrderAlertDeps } from '@/lib/push/order-alerts';
import type { PushMessage, PushOutcome } from '@/lib/push/apns';

const ORIGIN = 'http://localhost:3000';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const DEVICE = randomBytes(32).toString('hex');

let owner: TestMerchant;
let stranger: TestMerchant;
let second: string;
let token: string;

/** A request as the app sends it: bearer token, no cookie, no Origin. */
function app(method: string, path: string, options: { token?: string; store?: string; body?: unknown; cookie?: string } = {}) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers: {
      host: 'localhost:3000',
      authorization: `Bearer ${options.token ?? token}`,
      ...(options.store ? { 'x-store-id': options.store } : {}),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

/** Sign the app in the way the app does. */
async function signIn(cookie: string): Promise<string> {
  const back = await authorize(requestAs('GET', `/api/auth/mobile/authorize?challenge=${challenge}`, cookie));
  const code = new URL(back.headers.get('location')!).searchParams.get('code');
  const response = await redeem(app('POST', '/api/auth/mobile/token', { token: 'none', body: { code, verifier } }));
  return (await response.json()).data.token;
}

async function newOrder(storeId: string, fields: { status?: string; sync?: string; age?: string; total?: number } = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
       shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
       shipping_postal_code, billing_first_name, billing_last_name, billing_address_line1, billing_city,
       billing_state, billing_postal_code, subtotal, total_amount, payment_method, payment_status, status,
       fulfillment_sync_status, stripe_checkout_session_id, created_at)
     VALUES ($1, $2, 'shopper@example.test', 'Ada', 'Lovelace', 'Ada', 'Lovelace', '1 Secret Way', 'Austin', 'TX', '78701',
       'Ada', 'L', '1 Way', 'Austin', 'TX', '78701', 40, $6, 'card', 'paid', $3, $4, $7,
       LOCALTIMESTAMP - $5::interval) RETURNING id`,
    [storeId, `M-${randomUUID().slice(0, 12)}`, fields.status ?? 'processing', fields.sync ?? 'pushed',
      fields.age ?? '0 seconds', fields.total ?? 40, `cs_${randomUUID()}`]
  );
  const item = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, track_inventory) VALUES ($1, $2, 'Tee', $2, 20, FALSE) RETURNING id`,
    [storeId, randomUUID()]
  );
  await db.query(
    `INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name, unit_price, quantity, total_price)
     VALUES ($1, $2, $3, 'TEE', 'Tee', 20, 2, 40)`,
    [storeId, rows[0].id, item.rows[0].id]
  );
  return rows[0].id;
}

(isLocal ? describe : describe.skip)('the phone app', () => {
  beforeAll(async () => {
    prepareSessions();
    owner = await newMerchant();
    stranger = await newMerchant();
    const store = await db.query<{ id: string }>(
      `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public, timezone, created_at)
       VALUES ($1, 'Second', $2, true, true, 'Not/AZone', now() + interval '1 hour') RETURNING id`,
      [owner.userId, `second-${randomUUID()}`]
    );
    second = store.rows[0].id;
    token = await signIn(owner.cookie);
  });
  afterAll(async () => {
    await db.query('DELETE FROM job_queue WHERE store_id = ANY($1::uuid[])', [[owner.storeId, second, stranger.storeId]]);
    await removeMerchants();
    await getPool().end();
  });

  describe('signing in', () => {
    it('sends someone who is signed out, or signed in long ago, to the login page', async () => {
      const path = `/api/auth/mobile/authorize?challenge=${challenge}`;
      const expected = `${ORIGIN}/login?next=${encodeURIComponent(path)}`;
      expect((await authorize(requestAs('GET', path, ''))).headers.get('location')).toBe(expected);

      const old = await newMerchant();
      await db.query(`UPDATE auth_sessions SET created_at = now() - interval '6 minutes' WHERE user_id = $1`, [old.userId]);
      expect((await authorize(requestAs('GET', path, old.cookie))).headers.get('location')).toBe(expected);
    });

    it('uses a code once, and only with the secret behind it', async () => {
      const issue = async () => {
        const back = await authorize(requestAs('GET', `/api/auth/mobile/authorize?challenge=${challenge}`, owner.cookie));
        expect(back.headers.get('location')).toMatch(/^rebelshops:\/\/auth\?code=/);
        return new URL(back.headers.get('location')!).searchParams.get('code');
      };
      const trade = async (code: string | null, secret: string) =>
        (await redeem(app('POST', '/api/auth/mobile/token', { token: 'none', body: { code, verifier: secret } }))).status;

      const code = await issue();
      expect(await trade(code, 'someone-elses')).toBe(401);
      expect(await trade(code, verifier)).toBe(401);
      const another = await issue();
      expect(await trade(another, verifier)).toBe(200);
      expect(await trade(another, verifier)).toBe(401);
      const late = await issue();
      await db.query(`UPDATE mobile_auth_codes SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [owner.userId]);
      expect(await trade(late, verifier)).toBe(401);
    });

    it('does not take a cookie as a bearer token, or let a bad bearer token unlock the cookie', async () => {
      const cookieValue = decodeURIComponent(owner.cookie.split('=').slice(1).join('='));
      expect((await stores(app('GET', '/api/mobile/stores', { token: cookieValue }))).status).toBe(401);
      const forged = app('PUT', '/api/admin/store/visibility', { token: 'junk.junk', cookie: owner.cookie, body: { isPublic: false } });
      expect((await setVisibility(forged)).status).toBe(401);
    });
  });

  describe('choosing a store', () => {
    it('lists only the owner’s stores, and survives a timezone Postgres does not know', async () => {
      const { data } = await (await stores(app('GET', '/api/mobile/stores'))).json();
      expect(data.stores.map((store: { id: string }) => store.id)).toEqual([owner.storeId, second]);
    });

    it('reads and writes the named store', async () => {
      const id = await newOrder(second, { total: 12.34 });
      const listed = await (await orders(app('GET', '/api/admin/orders', { store: second }))).json();
      expect(listed.data.orders.map((order: { id: string }) => order.id)).toEqual([id]);
      expect((await (await orders(app('GET', '/api/admin/orders'))).json()).data.orders).toEqual([]);

      const day = await (await home(app('GET', '/api/mobile/home', { store: second }))).json();
      expect(day.data).toMatchObject({ store: { id: second, salesTodayCents: 1234, ordersToday: 1, toShip: 1 } });
      expect(day.data.days).toHaveLength(7);
      expect(day.data.days[6].cents).toBe(1234);

      await setVisibility(app('PUT', '/api/admin/store/visibility', { store: second, body: { isPublic: false } }));
      const { rows } = await db.query('SELECT id FROM stores WHERE owner_id = $1 AND is_public', [owner.userId]);
      expect(rows).toEqual([{ id: owner.storeId }]);
    });

    it.each(['a stranger’s store', 'nonsense'])('gives no store at all for %s, rather than another one', async (which) => {
      const store = which === 'nonsense' ? 'nonsense' : stranger.storeId;
      expect((await home(app('GET', '/api/mobile/home', { store }))).status).toBe(404);
      expect((await orders(app('GET', '/api/admin/orders', { store }))).status).toBe(404);
      await setVisibility(app('PUT', '/api/admin/store/visibility', { store, body: { isPublic: false } }));
      const { rows } = await db.query('SELECT is_public FROM stores WHERE id = ANY($1::uuid[])', [[owner.storeId, stranger.storeId]]);
      expect(rows).toEqual([{ is_public: true }, { is_public: true }]);
    });
  });

  it('puts sold out before low before fine, and shows no one else’s product', async () => {
    const add = async (name: string, stock: number) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO products (store_id, sku, name, slug, base_price, track_inventory, low_stock_threshold, status, is_active)
         VALUES ($1, $2, $3, $2, 20, TRUE, 5, 'active', TRUE) RETURNING id`,
        [owner.storeId, randomUUID(), name]
      );
      const variantId = (await findStockVariant(owner.storeId, rows[0].id)).variant_id;
      if (stock > 0) {
        await db.transaction((tx) =>
          postMovement({ storeId: owner.storeId, productId: rows[0].id, variantId, reason: 'po_receipt', delta: stock, referenceType: 'manual', actorUserId: owner.userId }, tx)
        );
      }
      return { id: rows[0].id };
    };
    const fine = await add('Fine', 6);
    const low = await add('Low', 5);
    const empty = await add('Empty', 0);
    const { data } = await (await products(app('GET', '/api/mobile/products?stock=out'))).json();
    expect(data.products).toMatchObject([{ id: empty.id, status: 'out_of_stock', stock: 0, optionsOut: 1 }]);
    expect(data.counts).toMatchObject({ out: 1, low: 1 });
    const all = (await (await products(app('GET', '/api/mobile/products?search=o'))).json()).data;
    expect(all.products.map((row: { id: string }) => row.id)).toEqual([low.id]);
    const listed = (await (await products(app('GET', '/api/mobile/products'))).json()).data.products;
    expect(listed.slice(0, 3)).toMatchObject([
      { id: empty.id, status: 'out_of_stock' }, { id: low.id, status: 'low_stock', stock: 5 }, { id: fine.id, status: 'in_stock', stock: 6 },
    ]);

    const context = (id: string) => ({ params: Promise.resolve({ id }) });
    const mine = await product(app('GET', '/api/mobile/products/x'), context(empty.id));
    expect((await mine.json()).data.variants).toMatchObject([{ stock: 0, lowAt: 5, status: 'out_of_stock' }]);
    const theirs = await product(app('GET', '/api/mobile/products/x', { token: await signIn(stranger.cookie) }), context(empty.id));
    expect(theirs.status).toBe(404);
  });

  describe('alerts', () => {
    const sent: { message: PushMessage; tokens: string[] }[] = [];
    let outcome: PushOutcome = 'sent';
    const deps: OrderAlertDeps = {
      config: { keyId: 'k', teamId: 't', privateKey: 'p', bundleId: 'b' },
      send: async (_config, targets, message) => {
        sent.push({ message, tokens: targets.map((target) => target.token) });
        return new Map(targets.map((target) => [target.id, outcome]));
      },
    };
    const register = (as = token) =>
      postDevice(app('POST', '/api/mobile/device', { token: as, body: { token: DEVICE, environment: 'sandbox' } }));
    const alert = (orderId: string, kind: 'new_order' | 'not_sent' = 'new_order', storeId = owner.storeId) =>
      processOrderAlertJob({ order_id: orderId, store_id: storeId, kind }, deps);
    const change = (body: unknown) => putAlerts(app('PUT', '/api/mobile/alerts', { body }));

    beforeEach(async () => {
      sent.length = 0;
      outcome = 'sent';
      await register();
    });

    it('says what sold and for how much, never who to, and only once', async () => {
      const id = await newOrder(owner.storeId);
      await alert(id);
      await alert(id);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        tokens: [DEVICE],
        message: { title: 'Test', subtitle: 'New order for $40.00', body: '2 × Tee', data: { orderId: id, storeId: owner.storeId } },
      });
      expect(JSON.stringify(sent)).not.toMatch(/Ada|Lovelace|Secret|shopper/);
    });

    it('retries a phone Apple could not reach, and forgets one that is gone', async () => {
      const id = await newOrder(owner.storeId);
      outcome = 'failed';
      await expect(alert(id)).rejects.toThrow('could not be reached');
      outcome = 'gone';
      await alert(id);
      expect(sent).toHaveLength(2);
      expect((await db.query('SELECT 1 FROM push_devices WHERE token = $1', [DEVICE])).rows).toEqual([]);
    });

    it('follows the switches', async () => {
      await change({ store: { id: second, on: false }, showDetails: false });
      await alert(await newOrder(second), 'new_order', second);
      expect(sent).toEqual([]);
      await alert(await newOrder(owner.storeId));
      expect(sent[0].message).toMatchObject({ body: 'New order' });
      expect(sent[0].message.subtitle).toBeUndefined();
      await change({ store: { id: second, on: true }, showDetails: true });
    });

    it('will not mute a store for someone who does not own it', async () => {
      await change({ store: { id: stranger.storeId, on: false } });
      expect((await db.query('SELECT 1 FROM push_muted_stores WHERE store_id = $1', [stranger.storeId])).rows).toEqual([]);
    });

    it('skips old orders, other stores’ orders, and one that has since reached ShipStation', async () => {
      await alert(await newOrder(owner.storeId, { age: '25 hours' }));
      await alert(await newOrder(stranger.storeId));
      await alert(await newOrder(owner.storeId, { sync: 'pushed' }), 'not_sent');
      expect(sent).toEqual([]);
    });

    it('warns about an order ShipStation did not take', async () => {
      await db.query(
        `INSERT INTO store_integrations (store_id, integration_type, is_active, api_key_encrypted) VALUES ($1, 'shipstation', true, 'x')`,
        [owner.storeId]
      );
      const id = await newOrder(owner.storeId, { sync: 'failed' });
      await alertIfNotSent(id, owner.storeId);
      const queued = await db.query(`SELECT payload FROM job_queue WHERE store_id = $1 AND job_type = 'merchant_alert'`, [owner.storeId]);
      expect(queued.rows).toEqual([{ payload: { order_id: id, store_id: owner.storeId, kind: 'not_sent' } }]);
      await alert(id, 'not_sent');
      expect(sent[0].message.subtitle).toBe("An order isn't in ShipStation");
    });

    it('stops when that phone signs out', async () => {
      const other = await signIn(owner.cookie);
      await register(other);
      await logout(app('POST', '/api/auth/logout', { token: other }));
      await alert(await newOrder(owner.storeId));
      expect(sent).toEqual([]);
    });
  });
});
