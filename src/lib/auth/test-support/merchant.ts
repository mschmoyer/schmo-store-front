/** Signed-in merchants for tests that call route handlers against a real database. */

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { sessionCookieName, setSessionCookie } from '../session-cookie';

const ORIGIN = 'http://localhost:3000';
const created: string[] = [];

/** A merchant and the cookie that signs them in. */
export interface TestMerchant {
  userId: string;
  storeId: string;
  cookie: string;
}

/** Give the process the settings a session needs. Call in `beforeAll`. */
export function prepareSessions(): void {
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
}

/**
 * Create a signed-in merchant.
 *
 * @param options - `withStore: false` for someone who has only just signed up.
 * @returns The merchant; `storeId` is empty without a store.
 */
export async function newMerchant({ withStore = true } = {}): Promise<TestMerchant> {
  const tag = randomUUID();
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'T', 'B') RETURNING id`,
    [`merchant-${tag}@example.test`]
  );
  const userId = user.rows[0].id;
  created.push(userId);
  let storeId = '';
  if (withStore) {
    const store = await db.query<{ id: string }>(
      `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public, is_demo)
       VALUES ($1, 'Test', $2, true, true, true) RETURNING id`,
      [userId, `merchant-${tag}`]
    );
    storeId = store.rows[0].id;
  }
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
    [userId, tag]
  );
  const signed = setSessionCookie(NextResponse.json({}), tag).cookies.get(sessionCookieName())?.value ?? '';
  return { userId, storeId, cookie: `${sessionCookieName()}=${encodeURIComponent(signed)}` };
}

/**
 * Build a same-origin request.
 *
 * @param method - HTTP method.
 * @param path - Path and query.
 * @param cookie - From {@link TestMerchant}.
 * @param body - Sent as JSON when given.
 * @returns The request.
 */
export function requestAs(method: string, path: string, cookie: string, body?: unknown): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers: { host: 'localhost:3000', origin: ORIGIN, cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Delete everything {@link newMerchant} made. Call in `afterAll`, before closing the pool. */
export async function removeMerchants(): Promise<void> {
  await db.query('DELETE FROM orders WHERE store_id IN (SELECT id FROM stores WHERE owner_id = ANY($1::uuid[]))', [created]);
  await db.query('DELETE FROM purchase_orders WHERE store_id IN (SELECT id FROM stores WHERE owner_id = ANY($1::uuid[]))', [created]);
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [created]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [created]);
}
