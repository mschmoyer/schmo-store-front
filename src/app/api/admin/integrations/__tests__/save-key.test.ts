/**
 * @jest-environment node
 */

/**
 * Saving a ShipStation key, against a real database and a fake ShipStation: what needs a second step, what
 * a blank key means, and whether the account behind the key is asked to send tracking.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sessionCookieName, setSessionCookie } from '@/lib/auth/session-cookie';
import { db, getPool } from '@/lib/database/connection';
import { getIntegration, saveCredentials } from '@/lib/shipstation/credentials';
import { fakeShipStation, type Fake } from '@/lib/shipstation/test-support/fakeShipStation';
import { WEBHOOK_EVENTS } from '@/lib/shipstation/webhookRegistration';
import { POST } from '../route';

// ShipStation only delivers to https, so registration is not even attempted from an http origin.
const ORIGIN = 'https://shop.example.test';
const OLD_KEY = 'the-key-already-in-use';
const users: string[] = [];
const realFetch = global.fetch;
/** The account behind whatever key is used. Nothing here can reach the real one. */
let account: Fake;
/** The keys ShipStation was called with. */
let keysUsed: Set<string | null>;

/** A signed-in merchant with a store, who has or has not just passed a second step. */
async function newMerchant(verified: boolean): Promise<{ storeId: string; cookie: string }> {
  const tag = randomUUID();
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'S', 'K') RETURNING id`,
    [`save-key-${tag}@example.test`]
  );
  const userId = user.rows[0].id;
  users.push(userId);
  const store = await db.query<{ id: string }>(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Keys', $2, true, true) RETURNING id`,
    [userId, `save-key-${tag}`]
  );
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at, mfa_verified_at)
     VALUES ($1, $2, now() + interval '1 day', CASE WHEN $3 THEN now() END)`,
    [userId, tag, verified]
  );
  const signed = setSessionCookie(NextResponse.json({}), tag).cookies.get(sessionCookieName())?.value ?? '';
  return { storeId: store.rows[0].id, cookie: `${sessionCookieName()}=${encodeURIComponent(signed)}` };
}

async function save(cookie: string, body: object) {
  const response = await POST(
    new NextRequest(`${ORIGIN}/api/admin/integrations`, {
      method: 'POST',
      headers: { host: new URL(ORIGIN).host, origin: ORIGIN, cookie },
      body: JSON.stringify({ integrationType: 'shipstation', ...body }),
    })
  );
  return { status: response.status, body: await response.json() };
}

/** What is on record about the store's webhooks. */
async function registered(storeId: string) {
  const { rows } = await db.query<{ webhook_id: string | null; webhook_registered_at: Date | null }>(
    `SELECT webhook_id, webhook_registered_at FROM store_integrations WHERE store_id = $1`,
    [storeId]
  );
  return rows[0];
}

/** A store on `OLD_KEY`, subscribed through that key's account. */
async function connectedMerchant() {
  const merchant = await newMerchant(true);
  await saveCredentials({ storeId: merchant.storeId, apiKey: OLD_KEY, isActive: true });
  await db.query(
    `UPDATE store_integrations SET webhook_id = 'old-account', webhook_registered_at = now() WHERE store_id = $1`,
    [merchant.storeId]
  );
  return merchant;
}

beforeEach(() => {
  account = fakeShipStation();
  keysUsed = new Set();
  const answer = account.network.fetchImpl;
  global.fetch = (async (input, init) => {
    keysUsed.add(new Headers(init?.headers).get('api-key'));
    return answer(input, init);
  }) as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

beforeAll(() => {
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.SHIPSTATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
});

afterAll(async () => {
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
  await getPool().end();
});

it.each([['a new key', { apiKey: 'a-replacement-key' }], ['settings alone', { isActive: false }]])(
  'refuses %s without a second step, and leaves the stored key in use',
  async (_name, body) => {
    const { storeId, cookie } = await newMerchant(false);
    await saveCredentials({ storeId, apiKey: OLD_KEY, isActive: true });

    expect(await save(cookie, body)).toMatchObject({ status: 403, body: { code: 'MFA_ENROLL_REQUIRED' } });
    expect(await getIntegration(storeId)).toMatchObject({ credential: OLD_KEY, isActive: true });
    expect(account.calls).toEqual([]);
  }
);

it('stores a new key after one, and answers with its mask rather than the key', async () => {
  const { storeId, cookie } = await newMerchant(true);
  await saveCredentials({ storeId, apiKey: OLD_KEY, isActive: true });

  const saved = await save(cookie, { apiKey: ' a-replacement-key ' });
  expect(saved.status).toBe(200);
  expect(saved.body.data.integration.configuration.apiKeyMasked).toBe('••••••••-key');
  expect(JSON.stringify(saved.body)).not.toContain('a-replacement-key');
  expect(await getIntegration(storeId)).toMatchObject({ credential: 'a-replacement-key' });
});

it('keeps the stored key when the field was left blank', async () => {
  const { storeId, cookie } = await newMerchant(true);
  await saveCredentials({ storeId, apiKey: OLD_KEY, isActive: true });

  expect((await save(cookie, { apiKey: '  ', autoSyncEnabled: true })).status).toBe(200);
  expect(await getIntegration(storeId)).toMatchObject({ credential: OLD_KEY });
});

it('refuses a blank key when there is none to keep', async () => {
  const { storeId, cookie } = await newMerchant(true);
  expect(await save(cookie, {})).toMatchObject({ status: 400, body: { success: false } });
  expect(await getIntegration(storeId)).toBeNull();
});

describe('asking ShipStation for tracking events', () => {
  it('subscribes the new key’s account, to this store’s address only', async () => {
    const other = await connectedMerchant();
    const { storeId, cookie } = await connectedMerchant();

    const saved = await save(cookie, { apiKey: 'a-replacement-key' });
    expect(saved.body.data.webhookRegistration).toEqual({ ok: true });
    expect([...keysUsed]).toEqual(['a-replacement-key']);

    const { webhookToken } = (await getIntegration(storeId)) ?? {};
    expect(account.hooks.map((hook) => [hook.event, hook.url])).toEqual(
      WEBHOOK_EVENTS.map((event) => [event, `${ORIGIN}/api/shipstation/webhook/${webhookToken}`])
    );
    // The address authenticates deliveries, so it is not repeated to the page.
    expect(JSON.stringify(saved.body)).not.toContain(webhookToken);
    expect((await registered(storeId)).webhook_id).toBe(account.hooks[0].webhook_id);
    expect((await registered(other.storeId)).webhook_id).toBe('old-account');
  });

  it('keeps the key when ShipStation refuses, says so, and forgets the old account’s subscription', async () => {
    const { storeId, cookie } = await connectedMerchant();
    let tries = 0;
    global.fetch = (async () => {
      tries += 1;
      return new Response('{}', { status: 503 });
    }) as typeof fetch;

    const saved = await save(cookie, { apiKey: 'a-replacement-key' });
    expect(saved).toMatchObject({
      status: 200,
      body: { success: true, data: { webhookRegistration: { ok: false, error: expect.stringContaining('503') } } },
    });
    expect(await getIntegration(storeId)).toMatchObject({ credential: 'a-replacement-key' });
    expect(await registered(storeId)).toEqual({ webhook_id: null, webhook_registered_at: null });
    // The merchant is waiting on this answer, so it does not retry for as long as a background job would.
    expect(tries).toBe(2);
  });

  it('gives a store that missed out another try when it saves without a key', async () => {
    const { storeId, cookie } = await newMerchant(true);
    await saveCredentials({ storeId, apiKey: OLD_KEY, isActive: true });

    expect((await save(cookie, {})).body.data.webhookRegistration).toEqual({ ok: true });
    expect((await save(cookie, { apiKey: OLD_KEY })).body.data.webhookRegistration).toEqual({ ok: true });
    expect([...keysUsed]).toEqual([OLD_KEY]);
    expect(account.hooks).toHaveLength(WEBHOOK_EVENTS.length);
  });

  it('keeps the record of a subscription when the key did not change', async () => {
    const { storeId, cookie } = await connectedMerchant();
    global.fetch = (async () => new Response('{}', { status: 401 })) as typeof fetch;
    expect((await save(cookie, { apiKey: OLD_KEY })).body.data.webhookRegistration.ok).toBe(false);
    expect((await registered(storeId)).webhook_id).toBe('old-account');
  });

  it('does not ask, or report a failure, when the integration is switched off', async () => {
    const { cookie } = await connectedMerchant();
    const saved = await save(cookie, { apiKey: 'a-replacement-key', isActive: false });
    expect(saved).toMatchObject({ status: 200, body: { data: { webhookRegistration: null } } });
    expect(account.calls).toEqual([]);
  });

  it('replaces a stored key that can no longer be read', async () => {
    const { storeId, cookie } = await connectedMerchant();
    await db.query(`UPDATE store_integrations SET api_key_encrypted = 'ssenc:v1:bad' WHERE store_id = $1`, [storeId]);
    expect((await save(cookie, { apiKey: 'a-replacement-key' })).status).toBe(200);
    expect(await getIntegration(storeId)).toMatchObject({ credential: 'a-replacement-key' });
  });
});
