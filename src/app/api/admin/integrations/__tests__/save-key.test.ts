/**
 * @jest-environment node
 */

/** Saving a ShipStation key, against a real database: what needs a second step, and what a blank key means. */

import { randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sessionCookieName, setSessionCookie } from '@/lib/auth/session-cookie';
import { db, getPool } from '@/lib/database/connection';
import { getIntegration, saveCredentials } from '@/lib/shipstation/credentials';
import { POST } from '../route';

const ORIGIN = 'http://localhost:3000';
const OLD_KEY = 'the-key-already-in-use';
const users: string[] = [];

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
      headers: { host: 'localhost:3000', origin: ORIGIN, cookie },
      body: JSON.stringify({ integrationType: 'shipstation', ...body }),
    })
  );
  return { status: response.status, body: await response.json() };
}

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
    expect(await getIntegration(storeId)).toMatchObject({ apiKey: OLD_KEY, isActive: true });
  }
);

it('stores a new key after one, and answers with its mask rather than the key', async () => {
  const { storeId, cookie } = await newMerchant(true);
  await saveCredentials({ storeId, apiKey: OLD_KEY, isActive: true });

  const saved = await save(cookie, { apiKey: ' a-replacement-key ' });
  expect(saved.status).toBe(200);
  expect(saved.body.data.integration.configuration.apiKeyMasked).toBe('••••••••-key');
  expect(JSON.stringify(saved.body)).not.toContain('a-replacement-key');
  expect(await getIntegration(storeId)).toMatchObject({ apiKey: 'a-replacement-key' });
});

it('keeps the stored key when the field was left blank', async () => {
  const { storeId, cookie } = await newMerchant(true);
  await saveCredentials({ storeId, apiKey: OLD_KEY, isActive: true });

  expect((await save(cookie, { apiKey: '  ', autoSyncEnabled: true })).status).toBe(200);
  expect(await getIntegration(storeId)).toMatchObject({ apiKey: OLD_KEY });
});

it('refuses a blank key when there is none to keep', async () => {
  const { storeId, cookie } = await newMerchant(true);
  expect(await save(cookie, {})).toMatchObject({ status: 400, body: { success: false } });
  expect(await getIntegration(storeId)).toBeNull();
});
