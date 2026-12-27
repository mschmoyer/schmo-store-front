/**
 * @jest-environment node
 */

/**
 * Stores that signed in to ShipStation: signing in, staying signed in, and everything a store on an API
 * key can do. Real database, real MCP client, and a stand-in for ShipStation's side of both.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { GET as callback } from '@/app/api/shipstation/oauth/callback/route';
import { POST as start } from '@/app/api/shipstation/oauth/start/route';
import { PATCH as changeFlag } from '@/app/api/platform/flags/route';
import { sessionCookieName, setSessionCookie } from '@/lib/auth/session-cookie';
import { db, getPool } from '@/lib/database/connection';
import { withConnections } from '@/lib/database/test-support/connections';
import { isFlagOn } from '@/lib/platform/flags';
import { mockShipStationMcp } from '../../../../scripts/mock-shipstation-mcp.mjs';
import { shipStationFetch } from '../client';
import { RECONNECT_MESSAGE } from '../credential';
import { getActiveShipStationStores, getIntegration, getIntegrationSummary, saveCredentials } from '../credentials';
import { claimSignIn, redeemCode, startSignIn, type OAuthTokens } from '../oauth';
import { enqueueOrderPush, processOrderPushJob } from '../orderPush';
import { runSyncPage, syncProductsPage, syncShipmentsPage } from '../sync';
import { fakeShipStation, type Fake } from '../test-support/fakeShipStation';
import { WEBHOOK_EVENTS, registerStoreWebhook, unregisterStoreWebhook } from '../webhookRegistration';

const APP = 'https://shop.example.test';
const users: string[] = [];
const realFetch = global.fetch;
let account: Fake;
let mcp: ReturnType<typeof mockShipStationMcp>;
/** Everything asked of ShipStation, as `METHOD host/path`. */
let requests: string[];
/** Set to answer something other than what ShipStation would. */
let intercept: ((request: Request) => Promise<Response | null>) | null;

interface Merchant {
  storeId: string;
  userId: string;
  cookie: string;
}

/** A signed-in merchant with a store, who has or has not passed a second step. */
async function newMerchant(verified = true): Promise<Merchant> {
  const tag = randomUUID();
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'S', 'I') RETURNING id`,
    [`sign-in-${tag}@example.test`]
  );
  const userId = user.rows[0].id;
  users.push(userId);
  const store = await db.query<{ id: string }>(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Sign in', $2, true, true) RETURNING id`,
    [userId, `sign-in-${tag}`]
  );
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at, mfa_verified_at)
     VALUES ($1, $2, now() + interval '1 day', CASE WHEN $3 THEN now() END)`,
    [userId, tag, verified]
  );
  const signed = setSessionCookie(NextResponse.json({}), tag).cookies.get(sessionCookieName())?.value ?? '';
  return { storeId: store.rows[0].id, userId, cookie: `${sessionCookieName()}=${encodeURIComponent(signed)}` };
}

/** Press "Connect with ShipStation". */
async function press({ cookie }: Merchant, origin = APP) {
  const response = await start(
    new NextRequest(`${origin}/api/shipstation/oauth/start`, {
      method: 'POST',
      headers: { host: new URL(origin).host, origin, cookie },
      body: JSON.stringify({ returnTo: 'admin' }),
    })
  );
  return { status: response.status, body: (await response.json()) as { url: string; code?: string; error?: string } };
}

/** Arrive back from ShipStation, and read where we are sent. */
async function arrive({ cookie }: { cookie: string }, href: string) {
  const response = await callback(new NextRequest(href, { headers: { host: new URL(APP).host, cookie } }));
  expect(response.status).toBe(303);
  const to = new URL(response.headers.get('location') ?? '');
  expect(to.origin).toBe(APP);
  return `${to.pathname}${to.search}`;
}

/** Tokens from a completed sign-in, without going through the routes. */
async function tokensFor({ storeId, userId }: Merchant): Promise<OAuthTokens> {
  const back = new URL(mcp.decide(await startSignIn({ storeId, userId, returnTo: 'admin' })));
  const attempt = await claimSignIn(back.searchParams.get('state') ?? '', userId);
  if (!attempt) throw new Error('The attempt was not found');
  return redeemCode(attempt, {
    code: back.searchParams.get('code') ?? '',
    iss: back.searchParams.get('iss') ?? undefined,
  });
}

/** A store connected by signing in, with somewhere to ship from. */
async function signedIn(): Promise<Merchant> {
  const merchant = await newMerchant();
  await saveCredentials({
    storeId: merchant.storeId,
    oauth: await tokensFor(merchant),
    isActive: true,
    autoSyncEnabled: true,
    configuration: {
      shipFromAddress: {
        name: 'Dock', phone: '555-0100', address_line1: '1 Way', city_locality: 'Austin',
        state_province: 'TX', postal_code: '78701', country_code: 'US',
      },
    },
  });
  requests.length = 0;
  mcp.calls.length = 0;
  return merchant;
}

async function credentialOf(storeId: string) {
  const credential = (await getIntegration(storeId))?.credential;
  if (!credential) throw new Error('Not connected');
  return credential;
}

/** The stored row, ciphertext and all. */
async function stored(storeId: string) {
  const { rows } = await db.query<Record<string, unknown>>(
    `SELECT * FROM store_integrations WHERE store_id = $1`,
    [storeId]
  );
  return rows[0];
}

/** Ask ShipStation for warehouses as this store. */
const ask = async (storeId: string) =>
  shipStationFetch('/v2/warehouses', { credential: await credentialOf(storeId), ...account.network });

/** Word for word what ShipStation answered for rebelshops.com on 2026-12-24. */
async function refuseAddress(request: Request): Promise<Response | null> {
  if (new URL(request.url).pathname !== '/register') return null;
  return Response.json(
    { error: 'invalid_redirect_uri', error_description: `Redirect URI '${APP}/api/shipstation/oauth/callback' is not allowed.` },
    { status: 400 }
  );
}

/** Turn signing in on or off without asking ShipStation. */
async function setSignIn(enabled: boolean): Promise<void> {
  await db.query(
    `INSERT INTO platform_flags (key, enabled) VALUES ('shipstation_sign_in', $1)
     ON CONFLICT (key) DO UPDATE SET enabled = $1`,
    [enabled]
  );
}

let wasOn: boolean;

beforeAll(async () => {
  wasOn = await isFlagOn('shipstation_sign_in');
  await setSignIn(true);
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.SHIPSTATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.NEXT_PUBLIC_APP_URL = APP;
});

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
  // Each test has its own ShipStation, which has never heard of a client registered with the last one.
  await db.query('DELETE FROM shipstation_oauth_clients WHERE redirect_uri LIKE $1', [`${APP}/%`]);
  account = fakeShipStation();
  requests = [];
  intercept = null;
  const api = account.network.fetchImpl;
  mcp = mockShipStationMcp({
    origin: 'https://mcp.shipstation.com',
    api: (path: string, init?: RequestInit) => api(`https://api.shipstation.com${path}`, init),
  });
  // Nothing in this file may reach the real ShipStation, whoever makes the call.
  account.network.fetchImpl = global.fetch = (async (input, init) => {
    const request = new Request(input, init);
    const { host, pathname } = new URL(request.url);
    requests.push(`${request.method} ${host}${pathname}`);
    if (host !== 'mcp.shipstation.com') throw new Error(`Unexpected request to ${host}`);
    return (await intercept?.(request.clone())) ?? mcp.handle(request);
  }) as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

afterAll(async () => {
  await setSignIn(wasOn);
  await db.query('DELETE FROM job_queue WHERE store_id IN (SELECT id FROM stores WHERE owner_id = ANY($1::uuid[]))', [users]);
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM shipstation_oauth_clients WHERE redirect_uri LIKE $1', [`${APP}/%`]);
  await getPool().end();
});

describe('signing in', () => {
  it('connects the store, replaces its API key, and subscribes it to tracking', async () => {
    const merchant = await newMerchant();
    await saveCredentials({ storeId: merchant.storeId, apiKey: 'the-old-key', isActive: true });

    const { status, body } = await press(merchant);
    expect(status).toBe(200);
    expect(await arrive(merchant, mcp.decide(body.url))).toBe('/admin/integrations?shipstation=connected');

    const row = await stored(merchant.storeId);
    expect(row).toMatchObject({ is_active: true, has_credentials: true, api_key_encrypted: null, oauth_rejected_at: null });
    expect(JSON.stringify(row)).not.toMatch(/mock-access|mock-refresh|••••/);
    expect(account.hooks.map((hook) => hook.event)).toEqual([...WEBHOOK_EVENTS]);
    expect(await getIntegrationSummary(merchant.storeId, APP)).toMatchObject({
      connected: true, method: 'oauth', needsReconnect: false, apiKeyMasked: null,
    });
    expect(await getActiveShipStationStores()).toContainEqual(expect.objectContaining({ id: merchant.storeId }));
  });

  it('needs a second step, and the address its cookie belongs to', async () => {
    expect((await press(await newMerchant(false))).body.code).toBe('MFA_ENROLL_REQUIRED');
    const elsewhere = await press(await newMerchant(), 'https://preview.example.test');
    expect(elsewhere).toMatchObject({ status: 409, body: { error: expect.stringContaining(APP) } });
    expect(requests).toEqual([]);
  });

  it('works once, and only for whoever started it', async () => {
    const [merchant, other] = [await newMerchant(), await newMerchant()];
    const back = mcp.decide((await press(merchant)).body.url);

    // Finishing it in someone else's browser would point their store at this account.
    expect(await arrive(other, back)).toBe('/admin/integrations?shipstation=expired');
    expect(await stored(other.storeId)).toBeUndefined();
    expect(await arrive(merchant, back)).toBe('/admin/integrations?shipstation=connected');
    expect(await arrive(merchant, back)).toBe('/admin/integrations?shipstation=expired');
  });

  it('refuses one that took too long', async () => {
    const merchant = await newMerchant();
    const back = mcp.decide((await press(merchant)).body.url);
    await db.query(`UPDATE shipstation_oauth_attempts SET expires_at = now() WHERE store_id = $1`, [merchant.storeId]);
    expect(await arrive(merchant, back)).toBe('/admin/integrations?shipstation=expired');
    expect(await stored(merchant.storeId)).toBeUndefined();
  });

  it.each([
    ['was declined', 'declined', async () => {}, false],
    ['cannot read the account', 'unusable', async () => {
      intercept = async (request) => {
        const text = await request.text();
        return text.includes('get_warehouses')
          ? Response.json({
              jsonrpc: '2.0',
              id: (JSON.parse(text) as { id: number }).id,
              result: {
                isError: true,
                content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { message: 'Forbidden', status: 403 } }) }],
              },
            })
          : null;
      };
    }, true],
    ['could not be exchanged', 'failed', async () => {
      intercept = async (request) => (request.url.endsWith('/token') ? new Response('down', { status: 503 }) : null);
    }, true],
  ])('leaves the store as it was when it %s', async (_name, outcome, arrange, approved) => {
    const merchant = await newMerchant();
    await saveCredentials({ storeId: merchant.storeId, apiKey: 'the-old-key', isActive: true });
    const back = mcp.decide((await press(merchant)).body.url, approved);
    await arrange();
    expect(await arrive(merchant, back)).toBe(`/admin/integrations?shipstation=${outcome}`);
    expect(await credentialOf(merchant.storeId)).toBe('the-old-key');
  });

  it('refuses an answer from another issuer, without sending it the code', async () => {
    const merchant = await newMerchant();
    const back = new URL(mcp.decide((await press(merchant)).body.url));
    back.searchParams.set('iss', 'https://evil.example.test/');
    requests.length = 0;
    expect(await arrive(merchant, back.href)).toBe('/admin/integrations?shipstation=failed');
    expect(requests.filter((request) => request.endsWith('/token'))).toEqual([]);
  });

  it('registers once for everyone, and again for a merchant whose last try never came back', async () => {
    const [one, two] = [await newMerchant(), await newMerchant()];
    const client = async (merchant: Merchant) => new URL((await press(merchant)).body.url).searchParams.get('client_id');
    const first = await client(one);
    expect(await client(two)).toBe(first);
    // ShipStation says "unknown app" on its own page, so not coming back is all we would ever see.
    const second = await client(one);
    expect(second).not.toBe(first);
    expect(await client(await newMerchant())).toBe(second);
  });

  it('says so when ShipStation has not approved this address, and does not suggest trying again', async () => {
    const merchant = await newMerchant();
    intercept = refuseAddress;
    const { status, body } = await press(merchant);
    expect(status).toBe(409);
    expect(body.error).toMatch(/isn’t available yet.*API key/);
    expect(body.error).not.toMatch(/again/);
  });

  it('stays off until an operator turns it on, which ShipStation has to agree to', async () => {
    const [merchant, operator] = [await newMerchant(), await newMerchant()];
    await db.query('UPDATE users SET is_admin = true WHERE id = $1', [operator.userId]);
    const flip = async ({ cookie }: Merchant, enabled: boolean) => {
      const response = await changeFlag(
        new NextRequest(`${APP}/api/platform/flags`, {
          method: 'PATCH',
          headers: { host: new URL(APP).host, origin: APP, cookie },
          body: JSON.stringify({ key: 'shipstation_sign_in', enabled }),
        })
      );
      return { status: response.status, body: (await response.json()) as { error?: string } };
    };

    expect((await flip(merchant, false)).status).toBe(403);
    expect(await isFlagOn('shipstation_sign_in')).toBe(true);

    expect((await flip(operator, false)).status).toBe(200);
    requests.length = 0;
    const pressed = await press(merchant);
    expect(pressed.status).toBe(409);
    expect(pressed.body.error).toMatch(/API key/);
    expect(requests).toEqual([]);

    intercept = refuseAddress;
    const refused = await flip(operator, true);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/hasn’t approved our address/);
    expect(await isFlagOn('shipstation_sign_in')).toBe(false);

    intercept = null;
    expect((await flip(operator, true)).status).toBe(200);
    expect((await press(merchant)).status).toBe(200);

    const audit = await db.query<{ enabled: boolean }>(
      `SELECT (metadata->>'enabled')::boolean AS enabled FROM platform_admin_audit
        WHERE admin_user_id = $1 AND action = 'set_flag' ORDER BY created_at`,
      [operator.userId]
    );
    expect(audit.rows.map((row) => row.enabled)).toEqual([false, true]);
  });

  it('registers again when ShipStation says it has forgotten us', async () => {
    const merchant = await newMerchant();
    const { url } = (await press(merchant)).body;

    const back = mcp.decide(url);
    intercept = async (request) =>
      request.url.endsWith('/token') ? Response.json({ error: 'invalid_client' }, { status: 401 }) : null;
    expect(await arrive(merchant, back)).toBe('/admin/integrations?shipstation=failed');
    intercept = null;
    expect(await arrive(merchant, mcp.decide((await press(merchant)).body.url))).toBe(
      '/admin/integrations?shipstation=connected'
    );
  });
});

describe('staying signed in', () => {
  it('renews once, however many requests find the token has lapsed', async () => {
    const { storeId } = await signedIn();
    mcp.expire();
    // A refresh token works once here, so a second renewal would sign the store out.
    const answers = await Promise.all(Array.from({ length: 5 }, () => ask(storeId)));
    expect(answers.map((answer) => answer.ok)).toEqual([true, true, true, true, true]);
    expect(mcp.refreshes).toBe(1);
    expect((await ask(storeId)).ok).toBe(true);
    expect(mcp.refreshes).toBe(1);
  });

  it('renews ahead of time', async () => {
    const { storeId } = await signedIn();
    await db.query(`UPDATE store_integrations SET oauth_expires_at = now() + interval '30 seconds' WHERE store_id = $1`, [storeId]);
    expect((await ask(storeId)).ok).toBe(true);
    expect(mcp.refreshes).toBe(1);
    expect(((await stored(storeId)).oauth_expires_at as Date).getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
  });

  it('asks the merchant to reconnect once ShipStation ends it, and stops asking ShipStation', async () => {
    const merchant = await signedIn();
    mcp.revoke();
    expect(await ask(merchant.storeId)).toMatchObject({ ok: false, status: 401, retryable: false, error: RECONNECT_MESSAGE });

    // Still connected as far as every "is it connected?" query goes, so what fails is seen to fail.
    expect(await getIntegrationSummary(merchant.storeId, APP)).toMatchObject({ connected: true, needsReconnect: true });
    requests.length = 0;
    expect(await ask(merchant.storeId)).toMatchObject({ ok: false, error: RECONNECT_MESSAGE });
    expect(requests).toEqual([]);

    expect(await arrive(merchant, mcp.decide((await press(merchant)).body.url))).toContain('connected');
    expect(await getIntegrationSummary(merchant.storeId, APP)).toMatchObject({ needsReconnect: false });
    expect((await ask(merchant.storeId)).ok).toBe(true);
  });

  it('takes a forgotten registration for being signed out, on the one connection it holds', async () => {
    const { storeId } = await signedIn();
    const { oauth_client_id: clientId } = await stored(storeId);
    mcp.expire();
    intercept = async (request) =>
      request.url.endsWith('/token') ? Response.json({ error: 'invalid_client' }, { status: 401 }) : null;
    expect(await withConnections(1, () => ask(storeId))).toMatchObject({ ok: false, error: RECONNECT_MESSAGE });
    expect((await stored(storeId)).oauth_rejected_at).not.toBeNull();
    expect((await db.query('SELECT 1 FROM shipstation_oauth_clients WHERE client_id = $1', [clientId])).rowCount).toBe(0);
  });

  it('does not take trouble at ShipStation for being signed out', async () => {
    const { storeId } = await signedIn();
    mcp.expire();
    intercept = async (request) => (request.url.endsWith('/token') ? new Response('down', { status: 503 }) : null);
    expect(await ask(storeId)).toMatchObject({ ok: false, retryable: true });
    expect((await stored(storeId)).oauth_rejected_at).toBeNull();
    intercept = null;
    expect((await ask(storeId)).ok).toBe(true);
  });

  it('keeps a sign-in through a settings save, and drops it for a key', async () => {
    const { storeId } = await signedIn();
    await saveCredentials({ storeId, isActive: false, autoSyncEnabled: false });
    expect(typeof (await credentialOf(storeId))).toBe('object');

    await saveCredentials({ storeId, apiKey: 'a-new-key', isActive: true });
    expect(await credentialOf(storeId)).toBe('a-new-key');
    expect(await stored(storeId)).toMatchObject({
      oauth_access_token_encrypted: null, oauth_refresh_token_encrypted: null, oauth_client_id: null, oauth_connected_at: null,
    });
  });

  it('never uses another store’s sign-in', async () => {
    const [one, two] = [await signedIn(), await signedIn()];
    const before = await stored(two.storeId);
    mcp.expire();
    expect((await ask(one.storeId)).ok).toBe(true);
    expect(await stored(two.storeId)).toEqual(before);
  });
});

describe('what a signed-in store can do', () => {
  /** Products as ShipStation holds them. */
  const products = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      product_id: 1000 + index,
      sku: `MCP-${String(index).padStart(3, '0')}`,
      name: `Thing ${index}`,
      price: { amount: 12.5 },
      weight: { value: 8, unit: 'ounce' },
      active: true,
    }));

  it('imports whole products, not the summaries that come first', async () => {
    const { storeId } = await signedIn();
    account.products = products(1);
    expect(await syncProductsPage(await credentialOf(storeId), storeId, 1, account.network)).toMatchObject({ added: 1 });
    const { rows } = await db.query(
      `SELECT sku, base_price::float AS price, weight::float AS weight, weight_unit, shipstation_product_id FROM products WHERE store_id = $1`,
      [storeId]
    );
    expect(rows).toEqual([{ sku: 'MCP-000', price: 12.5, weight: 8, weight_unit: 'oz', shipstation_product_id: '1000' }]);
  });

  it('reads a list longer than a page, in pages, having fetched it once', async () => {
    const { storeId } = await signedIn();
    account.products = products(230);
    const credential = await credentialOf(storeId);
    const pages = [];
    for (let page = 1; page <= 3; page += 1) pages.push(await runSyncPage('products', credential, storeId, page, account.network));
    expect(pages.map((page) => page.hasMore)).toEqual([true, true, false]);
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM products WHERE store_id = $1`, [storeId]);
    expect(rows[0].n).toBe(230);
    expect(mcp.calls).toEqual(['list_products', 'reveal_tool_result']);
  });

  it('fails a sync rather than importing a list that came back short', async () => {
    const { storeId } = await signedIn();
    account.products = products(3);
    intercept = async (request) => {
      const text = await request.text();
      if (!text.includes('reveal_tool_result')) return null;
      return Response.json({
        jsonrpc: '2.0',
        id: (JSON.parse(text) as { id: number }).id,
        result: { content: [{ type: 'text', text: JSON.stringify({ products: products(1) }) }] },
      });
    };
    await expect(syncProductsPage(await credentialOf(storeId), storeId, 1, { ...account.network, maxAttempts: 1 })).rejects.toThrow();
  });

  /** A paid order for one thing. */
  async function newOrder(storeId: string) {
    const tag = randomUUID().slice(0, 8);
    const product = await db.query<{ id: string }>(
      `INSERT INTO products (store_id, sku, name, slug, base_price, weight, weight_unit)
       VALUES ($1, $2, 'Thing', $3, 10, 1, 'lb') RETURNING id`,
      [storeId, `SKU-${tag}`, `sku-${tag}`]
    );
    const order = await db.query<{ id: string; order_number: string }>(
      `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
          shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
          shipping_postal_code, shipping_country, shipping_method, subtotal, shipping_amount, total_amount,
          payment_status, status)
       VALUES ($1, $2, 'a@example.test', 'A', 'B', 'A', 'B', '1 St', 'Austin', 'TX', '78701', 'US',
               'standard', 10, 5, 15, 'paid', 'processing')
       RETURNING id, order_number`,
      [storeId, `M-${tag}`]
    );
    await db.query(
      `INSERT INTO order_items (order_id, store_id, product_id, product_sku, product_name, unit_price, quantity, total_price)
       VALUES ($1, $2, $3, $4, 'Thing', 10, 1, 10)`,
      [order.rows[0].id, storeId, product.rows[0].id, `SKU-${tag}`]
    );
    return { id: order.rows[0].id, number: order.rows[0].order_number };
  }
  const orderRow = async (id: string) =>
    (await db.query<Record<string, unknown>>(`SELECT * FROM orders WHERE id = $1`, [id])).rows[0];

  it('sends an order once, whole, even when the reply to the first try was lost', async () => {
    const { storeId } = await signedIn();
    const order = await newOrder(storeId);
    account.createFaults = ['lost'];
    await enqueueOrderPush({ storeId, orderId: order.id });
    await processOrderPushJob({ store_id: storeId, order_id: order.id }, account.network).catch(() => undefined);
    await processOrderPushJob({ store_id: storeId, order_id: order.id }, account.network);

    expect(account.shipments).toHaveLength(1);
    expect(account.shipments[0]).toMatchObject({
      external_shipment_id: order.number,
      create_sales_order: true,
      ship_to: expect.objectContaining({ email: 'a@example.test' }),
      items: [expect.objectContaining({ external_order_item_id: expect.any(String) })],
    });
    expect(await orderRow(order.id)).toMatchObject({
      fulfillment_sync_status: 'pushed', shipstation_shipment_id: account.shipments[0].shipment_id,
    });
  });

  it('marks an order as not sent when it has been signed out, saying what to do', async () => {
    const { storeId } = await signedIn();
    const order = await newOrder(storeId);
    mcp.revoke();
    await enqueueOrderPush({ storeId, orderId: order.id });
    await processOrderPushJob({ store_id: storeId, order_id: order.id }, account.network).catch(() => undefined);
    expect(account.shipments).toEqual([]);
    expect(await orderRow(order.id)).toMatchObject({ fulfillment_sync_error: expect.stringContaining('Reconnect') });
  });

  it('brings tracking back', async () => {
    const { storeId } = await signedIn();
    const order = await newOrder(storeId);
    await processOrderPushJob({ store_id: storeId, order_id: order.id }, account.network);
    const now = new Date().toISOString();
    account.labels = [{
      label_id: 'se-1', status: 'completed', shipment_id: account.shipments[0].shipment_id, external_shipment_id: order.number,
      tracking_number: '9400', carrier_code: 'usps', ship_date: now, created_at: now, voided: false, is_return_label: false,
    }];
    await syncShipmentsPage(await credentialOf(storeId), storeId, 1, account.network);
    expect(await orderRow(order.id)).toMatchObject({ status: 'shipped', tracking_number: '9400' });
  });

  it('subscribes to tracking once, and unsubscribes only itself', async () => {
    const { storeId } = await signedIn();
    account.hooks = [{ webhook_id: 'theirs', url: 'https://other.example.test/hook', event: 'track' }];
    expect(await registerStoreWebhook(storeId, APP, account.network)).toMatchObject({ ok: true, reused: false });
    expect(await registerStoreWebhook(storeId, APP, account.network)).toMatchObject({ ok: true, reused: true });
    expect(account.hooks).toHaveLength(1 + WEBHOOK_EVENTS.length);
    expect((await unregisterStoreWebhook(storeId, account.network)).ok).toBe(true);
    expect(account.hooks.map((hook) => hook.webhook_id)).toEqual(['theirs']);
  });

  it('retries when ShipStation is busy, for as long as it asked', async () => {
    const { storeId } = await signedIn();
    let busy = 2;
    const waits: number[] = [];
    intercept = async (request) =>
      request.url.endsWith('/mcp') && busy-- > 0
        ? new Response('slow down', { status: 429, headers: { 'retry-after': '7' } })
        : null;
    const answer = await shipStationFetch('/v2/warehouses', {
      credential: await credentialOf(storeId),
      fetchImpl: account.network.fetchImpl,
      sleepImpl: async (ms) => void waits.push(ms),
    });
    expect(answer).toMatchObject({ ok: true, attempts: 3 });
    expect(waits).toEqual([7000, 7000]);
  });
});
