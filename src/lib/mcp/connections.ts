/**
 * The row that makes a connection real, and ending it immediate.
 *
 * An access token stays valid until it expires, whatever we do. So every call also comes here, and a token
 * is worth nothing without a live row, an active owner, and a store they still own.
 */

import type { PoolClient } from 'pg';
import { appHost, isRecognisedApp } from '@/lib/auth/oauth/apps';
import { CONNECTION_DAYS } from '@/lib/auth/oauth/tokens';
import { db } from '@/lib/database/connection';
import { canUseMcp } from './access';
import type { ConnectedApp } from './connected-app';
import { isMcpScope, type McpScope } from './scopes';
import type { McpPrincipal, McpStore } from './types';

export { appHost, isRecognisedApp };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Calls shown per app under Connected apps. */
const RECENT_CALLS = 5;

/** How long after being refused a tool an app is taken to be asking for that permission. */
const JUST_REFUSED_MINUTES = 30;

interface PrincipalRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  client_id: string;
  client_name: string;
  scopes: string[];
  expired: boolean;
  stale: boolean;
  is_admin: boolean;
  stores: McpStore[];
}

/**
 * Settle who is calling.
 *
 * @param claims - From an access token whose signature, issuer, audience and expiry are already checked.
 * @returns The caller, or `null` when the token is genuine but the connection behind it is not usable:
 *   ended, expired, reopened since the token was issued, its owner deactivated or without a ticked store,
 *   or the feature switched off for them.
 */
export async function resolvePrincipal(claims: Record<string, unknown>): Promise<McpPrincipal | null> {
  const { sub, azp, iat, scope } = claims;
  if (typeof sub !== 'string' || !UUID.test(sub) || typeof azp !== 'string' || typeof iat !== 'number') return null;

  const { rows } = await db.query<PrincipalRow>(
    // `iat` counts whole seconds, so `connected_at` is cut to match, or a first token could be refused.
    `SELECT c.id, c.user_id, c.client_id, c.client_name, c.scopes, u.is_admin,
            c.expires_at <= now() AS expired,
            c.last_used_at IS NULL OR c.last_used_at < now() - interval '1 minute' AS stale,
            (SELECT coalesce(json_agg(json_build_object(
                      'id', s.id, 'slug', s.store_slug, 'name', s.store_name,
                      'currency', coalesce(s.currency, 'USD')) ORDER BY s.created_at, s.id), '[]')
               FROM mcp_connection_stores cs
               JOIN stores s ON s.id = cs.store_id AND s.owner_id = c.user_id
              WHERE cs.connection_id = c.id) AS stores
       FROM mcp_connections c
       JOIN users u ON u.id = c.user_id AND u.is_active
      WHERE c.user_id = $1 AND c.client_id = $2 AND c.revoked_at IS NULL
        AND date_trunc('second', c.connected_at) <= to_timestamp($3)`,
    [sub, azp, iat]
  );
  const row = rows[0];
  if (!row) return null;
  if (row.expired) {
    await endConnections(row.user_id, { id: row.id });
    return null;
  }
  if (row.stores.length === 0 || !(await canUseMcp(row.is_admin))) return null;

  // Once a minute is close enough for "last used", and spares a write on every call.
  if (row.stale) await db.query('UPDATE mcp_connections SET last_used_at = now() WHERE id = $1', [row.id]);

  const inToken = new Set(typeof scope === 'string' ? scope.split(' ') : []);
  return {
    kind: 'mcp',
    connectionId: row.id,
    userId: row.user_id,
    clientId: row.client_id,
    clientName: row.client_name,
    scopes: new Set(row.scopes.filter((held): held is McpScope => isMcpScope(held) && inToken.has(held))),
    stores: row.stores,
  };
}

/** Whether two lists hold the same things, in any order. */
const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.every((each) => b.includes(each)) && b.every((each) => a.includes(each));

/**
 * The stores a user owns, any of which an app may be let into.
 *
 * @param userId - The user.
 * @returns Oldest first, so the one their admin opens on leads.
 */
export async function ownedStores(userId: string): Promise<{ id: string; name: string }[]> {
  const { rows } = await db.query<{ id: string; name: string }>(
    'SELECT id, store_name AS name FROM stores WHERE owner_id = $1 ORDER BY created_at, id',
    [userId]
  );
  return rows;
}

/** What a merchant agreed to on the consent page. */
export interface Agreement {
  userId: string;
  clientId: string;
  /** The app's own claim about its name. */
  clientName: string;
  scopes: readonly McpScope[];
  /** Already checked to belong to the user, and checked again here. */
  storeIds: readonly string[];
}

/**
 * Let an app in, or change what a connected one may do. The new answer replaces the old one entirely.
 *
 * @param agreement - What was agreed.
 * @returns `changed` when a live connection may now do something different, `opened` for anything else,
 *   signing in again with the same answer included.
 * @throws When a store is not the user's, or there is no store or permission at all.
 */
export async function openConnection(agreement: Agreement): Promise<'opened' | 'changed'> {
  const { userId, clientId, clientName, scopes, storeIds } = agreement;
  if (scopes.length === 0 || storeIds.length === 0) throw new Error('A connection needs a permission and a store');

  return db.transaction(async (client) => {
    const live = await client.query<{ scopes: string[]; store_ids: string[] }>(
      `SELECT c.scopes,
              ARRAY(SELECT cs.store_id::text FROM mcp_connection_stores cs WHERE cs.connection_id = c.id) AS store_ids
         FROM mcp_connections c
        WHERE c.user_id = $1 AND c.client_id = $2 AND c.revoked_at IS NULL AND c.expires_at > now() FOR UPDATE`,
      [userId, clientId]
    );
    const before = live.rows[0];
    // A connection that ran out may still have refresh tokens. Reopening the row must not revive them.
    if (!before) await forgetGrants(client, userId, [clientId]);
    // The library skips the consent page for an app with a stored consent. Ours is always shown.
    await client.query('DELETE FROM "oauthConsent" WHERE "userId" = $1 AND "clientId" = $2', [userId, clientId]);

    const opened = await client.query<{ id: string }>(
      `INSERT INTO mcp_connections (user_id, client_id, client_name, scopes, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))
       ON CONFLICT (user_id, client_id) DO UPDATE
          SET client_name = EXCLUDED.client_name, scopes = EXCLUDED.scopes, connected_at = now(),
              expires_at = EXCLUDED.expires_at, revoked_at = NULL
       RETURNING id`,
      [userId, clientId, clientName, scopes, CONNECTION_DAYS]
    );
    const connectionId = opened.rows[0].id;
    await client.query('DELETE FROM mcp_connection_stores WHERE connection_id = $1', [connectionId]);
    const stores = await client.query(
      `INSERT INTO mcp_connection_stores (connection_id, store_id)
       SELECT $1, id FROM stores WHERE owner_id = $2 AND id = ANY($3::uuid[])`,
      [connectionId, userId, storeIds]
    );
    if (stores.rowCount !== new Set(storeIds).size) throw new Error('A store does not belong to this user');
    return before && !(sameMembers(before.scopes, scopes) && sameMembers(before.store_ids, storeIds)) ? 'changed' : 'opened';
  });
}

/**
 * Delete what an app could use to get another token.
 *
 * @param client - Inside a transaction.
 * @param userId - Whose apps.
 * @param clientIds - Which apps.
 */
async function forgetGrants(client: PoolClient, userId: string, clientIds: readonly string[]): Promise<void> {
  for (const table of ['oauthAccessToken', 'oauthRefreshToken', 'oauthConsent']) {
    await client.query(`DELETE FROM "${table}" WHERE "userId" = $1 AND "clientId" = ANY($2)`, [userId, clientIds]);
  }
}

/** A connection that was just ended. */
export interface EndedConnection {
  id: string;
  clientId: string;
  clientName: string;
}

/**
 * End a user's connections, all of it or none: the row, the refresh tokens and the stored consent.
 *
 * @param userId - Whose connections.
 * @param only - One connection by `id`, or one app by `clientId`. Every connection when left out.
 * @returns What was ended. Empty when nothing was live, so a caller cannot report work it did not do.
 */
export async function endConnections(
  userId: string,
  only: { id: string } | { clientId: string } | Record<string, never> = {}
): Promise<EndedConnection[]> {
  const id = 'id' in only ? only.id : null;
  if (id !== null && !UUID.test(id)) return [];
  return db.transaction(async (client) => {
    const { rows } = await client.query<{ id: string; client_id: string; client_name: string }>(
      `UPDATE mcp_connections SET revoked_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL
          AND ($2::uuid IS NULL OR id = $2) AND ($3::text IS NULL OR client_id = $3)
        RETURNING id, client_id, client_name`,
      [userId, id, 'clientId' in only ? only.clientId : null]
    );
    await forgetGrants(client, userId, rows.map((row) => row.client_id));
    return rows.map((row) => ({ id: row.id, clientId: row.client_id, clientName: row.client_name }));
  });
}

/** What an app may do already, for the consent page. */
export interface CurrentGrant {
  /** False when the app has just signed itself out in order to ask for more. */
  live: boolean;
  scopes: McpScope[];
  storeIds: string[];
  /** Permissions it does not hold and was refused a tool for a moment ago, so is probably here to ask for. */
  justRefused: McpScope[];
}

/**
 * What a merchant already lets an app do.
 *
 * Claude Code hands its token back before it asks for another permission, which ends the connection. Read as
 * a new app, it would be offered everything it had except the one thing it came for. So a connection the app
 * itself ended counts too, if it was refused something just before. One the merchant ended never does.
 *
 * @param userId - The merchant.
 * @param clientId - The app.
 * @returns The connection, or `null` when this is a new one.
 */
export async function currentGrant(userId: string, clientId: string): Promise<CurrentGrant | null> {
  const { rows } = await db.query<{ live: boolean; scopes: string[]; store_ids: string[]; refused: string[] }>(
    `SELECT c.scopes, c.revoked_at IS NULL AS live,
            ARRAY(SELECT cs.store_id::text FROM mcp_connection_stores cs WHERE cs.connection_id = c.id) AS store_ids,
            ARRAY(SELECT DISTINCT t.tool FROM mcp_tool_calls t
                   WHERE t.connection_id = c.id AND t.outcome = 'refused'
                     AND t.created_at > now() - make_interval(mins => $3)) AS refused
       FROM mcp_connections c
      WHERE c.user_id = $1 AND c.client_id = $2 AND c.expires_at > now()
        AND (c.revoked_at IS NULL
             OR (c.revoked_at > now() - make_interval(mins => $3)
                 AND EXISTS (SELECT 1 FROM auth_events e
                              WHERE e.user_id = c.user_id AND e.event = 'app_disconnected'
                                AND e.created_at >= c.revoked_at
                                AND e.metadata @> jsonb_build_object('by', 'app', 'connectionId', c.id))))`,
    [userId, clientId, JUST_REFUSED_MINUTES]
  );
  const row = rows[0];
  if (!row) return null;
  const { TOOLS } = await import('./registry');
  const held = row.scopes.filter(isMcpScope);
  const wanted = TOOLS.filter((tool) => row.refused.includes(tool.name)).map((tool) => tool.scope);
  const justRefused = [...new Set(wanted)].filter((scope) => !held.includes(scope));
  if (!row.live && justRefused.length === 0) return null;
  return { live: row.live, scopes: held, storeIds: row.store_ids, justRefused };
}

interface ConnectedAppRow extends Record<string, unknown> {
  id: string;
  client_id: string;
  client_name: string;
  scopes: string[];
  connected_at: Date;
  expires_at: Date;
  last_used_at: Date | null;
  stores: ConnectedApp['stores'];
  calls: { tool: string; outcome: 'ok' | 'refused' | 'error'; record_type: string | null; record_id: string | null; at: string }[];
}

/** Admin pages for what a tool changed. */
const RECORD_PAGES: Record<string, string> = { order: '/admin/orders', product: '/admin/products' };

/**
 * A user's live connections, for Connected apps.
 *
 * @param userId - Whose.
 * @returns Newest first, each with its last few calls.
 */
export async function listConnections(userId: string): Promise<ConnectedApp[]> {
  // Loaded here so that signing in and refreshing a token do not pull in every tool.
  const { TOOLS } = await import('./registry');
  const { rows } = await db.query<ConnectedAppRow>(
    `SELECT c.id, c.client_id, c.client_name, c.scopes, c.connected_at, c.expires_at, c.last_used_at,
            (SELECT coalesce(json_agg(json_build_object('id', s.id, 'name', s.store_name) ORDER BY s.created_at, s.id), '[]')
               FROM mcp_connection_stores cs
               JOIN stores s ON s.id = cs.store_id AND s.owner_id = c.user_id
              WHERE cs.connection_id = c.id) AS stores,
            (SELECT coalesce(json_agg(t ORDER BY t.at DESC), '[]')
               FROM (SELECT tool, outcome, record_type, record_id, created_at AS at FROM mcp_tool_calls
                      WHERE connection_id = c.id ORDER BY created_at DESC LIMIT ${RECENT_CALLS}) t) AS calls
       FROM mcp_connections c
      WHERE c.user_id = $1 AND c.revoked_at IS NULL AND c.expires_at > now()
      ORDER BY c.connected_at DESC`,
    [userId]
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.client_name,
    host: appHost(row.client_id),
    recognised: isRecognisedApp(row.client_id),
    scopes: row.scopes.filter(isMcpScope),
    stores: row.stores,
    connectedAt: row.connected_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    recentCalls: row.calls.map((call) => {
      const page = call.record_type ? RECORD_PAGES[call.record_type] : undefined;
      return {
        // A tool can be retired while its calls are still listed.
        tool: TOOLS.find((tool) => tool.name === call.tool)?.title ?? call.tool,
        outcome: call.outcome,
        href: page && call.record_id ? `${page}/${call.record_id}` : null,
        at: new Date(call.at).toISOString(),
      };
    }),
  }));
}
