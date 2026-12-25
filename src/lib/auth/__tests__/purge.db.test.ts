/**
 * @jest-environment node
 */

/** The daily clean-up, against a real Postgres: what has to go goes, and nothing that is in use does. */

jest.unmock('@/lib/database/connection');
jest.mock('../../mcp/calls', () => ({ purgeToolCalls: jest.fn(async () => 0) }));

import { randomUUID } from 'node:crypto';
import { db, getPool } from '@/lib/database/connection';
import { purgeToolCalls } from '@/lib/mcp/calls';
import { purgeExpiredAuth } from '../purge';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const users: string[] = [];
const clients: string[] = [];

interface AppState {
  /** SQL for when the connection was ended, or `NULL`. */
  revoked?: string;
  expires?: string;
  /** Whether there is a connection at all. */
  connected?: boolean;
  /** `NULL` for a row put there by hand. */
  discovery?: string;
}

/** An app that somebody connected, or once did, last read from its site a month ago. */
async function connectedApp({ revoked = 'NULL', expires = `now() + interval '1 day'`, connected = true, discovery = `'cimd'` }: AppState = {}): Promise<string> {
  const clientId = `https://purge-${randomUUID()}.example/client.json`;
  clients.push(clientId);
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name) VALUES ($1, 'P', 'P') RETURNING id`, [`purge-${randomUUID()}@example.test`]);
  const userId = user.rows[0].id;
  users.push(userId);
  await db.query(
    `INSERT INTO "oauthClient" ("clientId", "clientDiscoveryId", "redirectUris", "updatedAt")
     VALUES ($1, ${discovery}, '[]', now() - interval '30 days')`, [clientId]);
  if (connected) {
    await db.query(
      `INSERT INTO mcp_connections (user_id, client_id, client_name, scopes, expires_at, revoked_at)
       VALUES ($1, $2, 'App', '{orders:read}', ${expires}, ${revoked})`, [userId, clientId]);
  }
  await db.query(
    `INSERT INTO "oauthRefreshToken" (token, "clientId", "userId", "expiresAt", "createdAt", scopes)
     VALUES ($1, $2, $3, now() + interval '80 days', now(), '["orders:read"]')`, [randomUUID(), clientId, userId]);
  return clientId;
}

/** What is left of an app. */
async function remains(clientId: string): Promise<{ app: boolean; connection: boolean; tokens: boolean }> {
  const { rows } = await db.query<{ app: boolean; connection: boolean; tokens: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM "oauthClient" WHERE "clientId" = $1) AS app,
            EXISTS (SELECT 1 FROM mcp_connections WHERE client_id = $1) AS connection,
            EXISTS (SELECT 1 FROM "oauthRefreshToken" WHERE "clientId" = $1) AS tokens`, [clientId]);
  return rows[0];
}

(isLocal ? describe : describe.skip)('the daily clean-up', () => {
  afterAll(async () => {
    await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [users]);
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await db.query('DELETE FROM "oauthClient" WHERE "clientId" = ANY($1)', [clients]);
    await getPool().end();
  });

  it('keeps a live connection whole, and takes only what an ended one left', async () => {
    const live = await connectedApp();
    const ended = await connectedApp({ revoked: 'now()' });
    const ranOut = await connectedApp({ expires: 'now()' });
    const longGone = await connectedApp({ revoked: `now() - interval '91 days'` });
    const never = await connectedApp({ connected: false });
    const byHand = await connectedApp({ connected: false, discovery: 'NULL' });

    expect(await purgeExpiredAuth()).toBeGreaterThanOrEqual(5);

    expect(await remains(live)).toEqual({ app: true, connection: true, tokens: true });
    expect(await remains(ended)).toEqual({ app: false, connection: true, tokens: false });
    expect(await remains(ranOut)).toEqual({ app: false, connection: true, tokens: false });
    expect(await remains(longGone)).toEqual({ app: false, connection: false, tokens: false });
    expect(await remains(never)).toEqual({ app: false, connection: false, tokens: false });
    expect(await remains(byHand)).toEqual({ app: true, connection: false, tokens: false });
    expect(purgeToolCalls).toHaveBeenCalled();
  });

  it('gives every step its turn when one fails, and still says that it failed', async () => {
    const ended = await connectedApp({ revoked: 'now()' });
    const store = randomUUID();
    await db.query(`INSERT INTO stores (id, owner_id, store_name, store_slug) VALUES ($1, $2, 'P', $3)`, [store, users[0], `purge-${store}`]);
    await db.query(
      `INSERT INTO manual_order_quotes (store_id, user_id, priced, expires_at) VALUES ($1, $2, '{}', now() - interval '30 days')`,
      [store, users[0]]);
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(purgeToolCalls).mockRejectedValueOnce(new Error('locked'));

    await expect(purgeExpiredAuth()).rejects.toThrow('Could not purge app calls');

    quiet.mockRestore();
    expect((await remains(ended)).tokens).toBe(false);
    // The step after the one that failed.
    expect((await db.query('SELECT 1 FROM manual_order_quotes WHERE store_id = $1', [store])).rows).toHaveLength(0);
  });
});
