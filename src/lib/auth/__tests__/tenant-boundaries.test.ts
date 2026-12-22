/**
 * @jest-environment node
 */

/** Holes the 2026-12-22 review found, kept shut: one merchant acting on another, and the public on either. */

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { GET as monitoring, POST as monitoringAction } from '@/app/api/admin/integrations/monitoring/route';
import { POST as startSync } from '@/app/api/admin/sync/status/route';
import { GET as blogStats } from '@/app/api/blog/stats/route';
import { POST as quote } from '@/app/api/checkout/quote/route';
import { POST as connectShipStation } from '@/app/api/onboarding/shipstation/route';
import { GET as publicProducts } from '@/app/api/stores/[storeId]/products/route';
import { db, getPool } from '@/lib/database/connection';
import { BackgroundSyncService } from '@/lib/services/backgroundSyncService';
import { sessionCookieName, setSessionCookie } from '../session-cookie';

const ORIGIN = 'http://localhost:3000';
const merchants: string[] = [];

interface Merchant {
  userId: string;
  storeId: string;
  cookie: string;
}

/** A signed-in merchant with a store. */
async function newMerchant(isPublic = true): Promise<Merchant> {
  const tag = randomUUID();
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'T', 'B') RETURNING id`,
    [`tenant-${tag}@example.test`]
  );
  const userId = user.rows[0].id;
  merchants.push(userId);
  const store = await db.query<{ id: string }>(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Boundary', $2, true, $3) RETURNING id`,
    [userId, `tenant-${tag}`, isPublic]
  );
  await db.query(`INSERT INTO auth_sessions (user_id, token, expires_at) VALUES ($1, $2, now() + interval '1 day')`, [
    userId,
    tag,
  ]);
  const signed = setSessionCookie(NextResponse.json({}), tag).cookies.get(sessionCookieName())?.value ?? '';
  return { userId, storeId: store.rows[0].id, cookie: `${sessionCookieName()}=${encodeURIComponent(signed)}` };
}

/** Build a request, signed in when given a cookie. */
function request(path: string, cookie = '', body?: unknown): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { host: 'localhost:3000', origin: ORIGIN, cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** A failed job from forty days ago. */
async function failedJob(storeId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO job_queue (job_type, payload, status, store_id, completed_at)
     VALUES ('order_notification', '{"marker":"private"}', 'failed', $1, now() - interval '40 days') RETURNING id`,
    [storeId]
  );
  return rows[0].id;
}

/** A job's status, or undefined once deleted. */
async function statusOf(jobId: string): Promise<string | undefined> {
  const { rows } = await db.query<{ status: string }>('SELECT status FROM job_queue WHERE id = $1', [jobId]);
  return rows[0]?.status;
}

beforeAll(() => {
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
});

afterAll(async () => {
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [merchants]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [merchants]);
  await getPool().end();
});

describe('the job queue', () => {
  const path = '/api/admin/integrations/monitoring';

  it('shows a merchant only their own jobs', async () => {
    const [mine, theirs] = [await newMerchant(), await newMerchant()];
    const [myJob, theirJob] = [await failedJob(mine.storeId), await failedJob(theirs.storeId)];
    const text = await (await monitoring(request(`${path}?action=job-stats`, mine.cookie))).text();
    expect(text).toContain(myJob);
    expect(text).not.toContain(theirJob);
  });

  it('does not let a merchant retry or delete another’s jobs', async () => {
    const [mine, theirs] = [await newMerchant(), await newMerchant()];
    const theirJob = await failedJob(theirs.storeId);
    await monitoringAction(request(path, mine.cookie, { action: 'retry-failed-jobs', job_ids: [theirJob] }));
    await monitoringAction(request(path, mine.cookie, { action: 'retry-failed-jobs', retry_all: true }));
    expect(await statusOf(theirJob)).toBe('failed');
    await monitoringAction(request(path, mine.cookie, { action: 'cleanup-old-jobs', older_than_days: 30 }));
    expect(await statusOf(theirJob)).toBe('failed');

    await monitoringAction(request(path, theirs.cookie, { action: 'cleanup-old-jobs', older_than_days: 30 }));
    expect(await statusOf(theirJob)).toBeUndefined();
  });

  it('refuses an order that is not the caller’s', async () => {
    const mine = await newMerchant();
    const response = await monitoringAction(
      request(path, mine.cookie, { action: 'test-notification', order_id: randomUUID() })
    );
    expect(response.status).toBe(404);
  });
});

it('syncs the caller’s store, whichever store the body names', async () => {
  const [mine, theirs] = [await newMerchant(), await newMerchant()];
  const sync = jest.spyOn(BackgroundSyncService.prototype, 'syncStore').mockResolvedValue([] as never);
  const everyone = jest.spyOn(BackgroundSyncService.prototype, 'runFullSync');
  await startSync(request('/api/admin/sync/status', mine.cookie, { storeId: theirs.storeId }));
  await startSync(request('/api/admin/sync/status', mine.cookie, {}));
  expect(sync.mock.calls.map(([store]) => store.id)).toEqual([mine.storeId, mine.storeId]);
  expect(everyone).not.toHaveBeenCalled();
});

it('needs a second factor to connect ShipStation to a live store through onboarding', async () => {
  const live = await newMerchant();
  const response = await connectShipStation(
    request('/api/onboarding/shipstation', live.cookie, { apiKey: 'x'.repeat(40) })
  );
  expect(response.status).toBe(403);
});

describe('without signing in', () => {
  it('lists only published products of published stores', async () => {
    const [open, closed] = [await newMerchant(true), await newMerchant(false)];
    for (const { storeId } of [open, closed]) {
      await db.query(
        `INSERT INTO products (store_id, sku, name, slug, base_price, is_active)
         VALUES ($1, 'ON', 'On sale', 'on', 5, true), ($1, 'OFF', 'Hidden draft', 'off', 5, false)`,
        [storeId]
      );
    }
    const read = (storeId: string) =>
      publicProducts(request('/api/x?active_only=false'), { params: Promise.resolve({ storeId }) });
    const body = await (await read(open.storeId)).json();
    expect(body.products.map((product: { sku: string }) => product.sku)).toEqual(['ON']);
    expect((await read(closed.storeId)).status).toBe(404);
  });

  it('cannot price a cart at, or read blog statistics from, a private store', async () => {
    const { storeId } = await newMerchant(false);
    expect((await quote(request('/api/checkout/quote', '', { storeId, items: [] }))).status).toBe(404);
    expect((await blogStats(request(`/api/blog/stats?storeId=${storeId}`))).status).toBe(401);
  });
});
