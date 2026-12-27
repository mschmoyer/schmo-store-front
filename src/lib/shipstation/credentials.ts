/**
 * The one place that reads and writes ShipStation credentials.
 *
 * Consolidates what used to be five copies of `Buffer.from(x, 'base64')` scattered across route
 * handlers and services (audit P0-9). Everything here is store-scoped: no function in this module
 * can be called without naming a store, which is what makes the cross-tenant lookups in the old
 * auth path (P1-8) impossible to reintroduce by accident.
 *
 * Rows written before migration 022 hold base64-tagged values. They are transparently upgraded to
 * AES-256-GCM the first time they are read with a key configured, so the fleet self-heals without
 * a separate backfill job.
 */

import type { PoolClient } from 'pg';
import { db, type Queryable } from '@/lib/database/connection';
import {
  decryptSecret,
  encryptSecret,
  generateToken,
  isLegacyCiphertext,
  upgradeCiphertext
} from './crypto';
import { ReconnectRequiredError, type OAuthSession, type ShipStationCredential } from './credential';
import { renewTokens, type OAuthTokens } from './oauth';

/** Renew a token this long before it lapses, so it cannot run out halfway through a call. */
const RENEW_EARLY_MS = 60_000;

/** Columns this module reads from `store_integrations`. */
type IntegrationRow = {
  id: string;
  store_id: string;
  is_active: boolean | null;
  configuration: Record<string, unknown> | null;
  api_key_encrypted: string | null;
  api_secret_encrypted: string | null;
  oauth_access_token_encrypted: string | null;
  oauth_refresh_token_encrypted: string | null;
  oauth_expires_at: Date | null;
  oauth_client_id: string | null;
  oauth_connected_at: Date | null;
  oauth_rejected_at: Date | null;
  webhook_token: string | null;
  webhook_secret_encrypted: string | null;
  webhook_id: string | null;
  webhook_registered_at: Date | null;
  credentials_encryption_version: number | null;
  auto_sync_enabled: boolean | null;
  auto_sync_interval: string | null;
  last_sync_at: Date | null;
  sync_status: string | null;
  sync_error_message: string | null;
};

const SELECT_COLUMNS = `
  id,
  store_id,
  is_active,
  configuration,
  api_key_encrypted,
  api_secret_encrypted,
  oauth_access_token_encrypted,
  oauth_refresh_token_encrypted,
  oauth_expires_at,
  oauth_client_id,
  oauth_connected_at,
  oauth_rejected_at,
  webhook_token,
  webhook_secret_encrypted,
  webhook_id,
  webhook_registered_at,
  credentials_encryption_version,
  auto_sync_enabled,
  auto_sync_interval,
  last_sync_at,
  sync_status,
  sync_error_message
`;

/** A store's ShipStation integration, with secrets decrypted. */
export interface ShipStationIntegration {
  id: string;
  storeId: string;
  isActive: boolean;
  /** Pass to `shipStationFetch`. Null when the store has never connected. */
  credential: ShipStationCredential | null;
  apiSecret: string | null;
  configuration: Record<string, unknown>;
  webhookToken: string | null;
  webhookId: string | null;
  webhookRegisteredAt: Date | null;
  autoSyncEnabled: boolean;
  autoSyncInterval: string;
  lastSyncAt: Date | null;
  syncStatus: string | null;
  syncErrorMessage: string | null;
}

/** Non-secret summary safe to hand to an admin UI. */
export interface ShipStationIntegrationSummary {
  id: string | null;
  storeId: string;
  isActive: boolean;
  connected: boolean;
  /** How the store connected, or null when it has not. */
  method: 'api_key' | 'oauth' | null;
  /** The merchant has to sign in to ShipStation again before anything will work. */
  needsReconnect: boolean;
  apiKeyMasked: string | null;
  webhookUrl: string | null;
  webhookRegistered: boolean;
  autoSyncEnabled: boolean;
  autoSyncInterval: string;
  lastSyncAt: string | null;
  syncStatus: string | null;
  syncErrorMessage: string | null;
}

/**
 * Mask an API key for display. Shows only the last four characters.
 *
 * Deliberately narrower than the old debug logging, which printed the first six *and* last four of
 * a live key on every call (audit P1-7).
 *
 * @param apiKey - Plaintext key.
 * @returns A masked representation.
 */
export function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 4) {
    return '••••';
  }
  return `••••••••${apiKey.slice(-4)}`;
}

/**
 * Re-encrypt any legacy-format column on a row and persist the upgrade.
 *
 * @param row - Row just read from the database.
 * @returns Nothing; failures are logged and swallowed so a read never fails on an upgrade.
 */
async function upgradeRowEncryption(row: IntegrationRow): Promise<void> {
  const updates: string[] = [];
  const values: unknown[] = [];

  try {
    if (row.api_key_encrypted && isLegacyCiphertext(row.api_key_encrypted)) {
      const upgraded = upgradeCiphertext(row.api_key_encrypted);
      if (upgraded) {
        values.push(upgraded);
        updates.push(`api_key_encrypted = $${values.length}`);
      }
    }

    if (row.api_secret_encrypted && isLegacyCiphertext(row.api_secret_encrypted)) {
      const upgraded = upgradeCiphertext(row.api_secret_encrypted);
      if (upgraded) {
        values.push(upgraded);
        updates.push(`api_secret_encrypted = $${values.length}`);
      }
    }

    if (updates.length === 0) {
      return;
    }

    // Only over the values just read: a merchant may have replaced the key since.
    const at = values.push(row.id, row.api_key_encrypted, row.api_secret_encrypted);
    await db.query(
      `UPDATE store_integrations
         SET ${updates.join(', ')}, credentials_encryption_version = 1, updated_at = NOW()
       WHERE id = $${at - 2} AND api_key_encrypted IS NOT DISTINCT FROM $${at - 1}
         AND api_secret_encrypted IS NOT DISTINCT FROM $${at}`,
      values
    );

    console.info(`ShipStation credentials re-encrypted for store ${row.store_id}`);
  } catch (error) {
    console.error('Failed to upgrade ShipStation credential encryption:', error);
  }
}

/**
 * Read the raw integration row for a store.
 *
 * @param storeId - Store UUID.
 * @param options - `activeOnly` restricts to enabled integrations; `lockWith` keeps the row from changing
 *   until that transaction ends.
 * @returns The row, or null.
 */
async function readRow(
  storeId: string,
  options: { activeOnly?: boolean; lockWith?: PoolClient } = {}
): Promise<IntegrationRow | null> {
  const sql = `SELECT ${SELECT_COLUMNS}
       FROM store_integrations
      WHERE store_id = $1
        AND integration_type = 'shipstation'
        ${options.activeOnly ? 'AND is_active = true' : ''}
      LIMIT 1 ${options.lockWith ? 'FOR UPDATE' : ''}`;
  const result = options.lockWith
    ? await options.lockWith.query<IntegrationRow>(sql, [storeId])
    : await db.query<IntegrationRow>(sql, [storeId]);

  return result.rows[0] ?? null;
}

/**
 * Read a row's credential.
 *
 * @param row - Database row.
 * @returns The API key, a sign-in, or null.
 * @throws {ShipStationKeyError} When the encryption key is unavailable.
 */
function toCredential(row: IntegrationRow): ShipStationCredential | null {
  if (row.oauth_access_token_encrypted) return toSession(row);
  return row.api_key_encrypted ? decryptSecret(row.api_key_encrypted) : null;
}

/**
 * Whether a token is too close to lapsing to start a call with.
 *
 * @param expiresAt - When it lapses, if ShipStation said.
 * @returns True when it should be renewed first.
 */
function isLapsing(expiresAt: Date | null): boolean {
  return expiresAt !== null && expiresAt.getTime() - Date.now() < RENEW_EARLY_MS;
}

/**
 * Turn a signed-in row into something that hands out tokens.
 *
 * @param row - A row holding tokens.
 * @returns The session.
 * @throws {ShipStationKeyError} When the encryption key is unavailable.
 */
function toSession(row: IntegrationRow): OAuthSession {
  let accessToken = decryptSecret(row.oauth_access_token_encrypted ?? '');
  let expiresAt = row.oauth_expires_at;
  const refresh = async (fetchImpl: typeof fetch): Promise<void> => {
    ({ accessToken, expiresAt } = await renewStoredTokens(row.store_id, accessToken, fetchImpl));
  };
  return {
    cacheKey: `${row.store_id}:${row.oauth_connected_at?.toISOString() ?? ''}`,
    token: async (fetchImpl) => {
      if (row.oauth_rejected_at) throw new ReconnectRequiredError();
      if (isLapsing(expiresAt)) await refresh(fetchImpl);
      return accessToken;
    },
    refresh
  };
}

/**
 * Hold tokens that have not been saved yet, to check that they work first.
 *
 * @param storeId - The store they are for.
 * @param tokens - Straight from signing in.
 * @returns A session that is not renewed: it is minutes old and about to be replaced by the saved one.
 */
export function unsavedSession(storeId: string, tokens: OAuthTokens): OAuthSession {
  return {
    cacheKey: `${storeId}:unsaved:${generateToken()}`,
    token: async () => tokens.accessToken,
    refresh: async () => {
      throw new ReconnectRequiredError();
    }
  };
}

/**
 * Replace a store's access token, once, however many callers notice it has stopped working.
 *
 * A refresh token may be good for one use. Two requests using it at once would sign the store out, so
 * the row stays locked while ShipStation is asked, and whoever waited takes what the first one got.
 *
 * @param storeId - Store UUID.
 * @param stale - The token that no longer works.
 * @param fetchImpl - Reaches the token endpoint.
 * @returns A token that differs from `stale`.
 * @throws {ReconnectRequiredError} When the sign-in is over, or the store now connects another way.
 */
async function renewStoredTokens(
  storeId: string,
  stale: string,
  fetchImpl: typeof fetch
): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
  const renewed = await db.transaction(async (client) => {
    const locked = await client.query<IntegrationRow>(
      `SELECT ${SELECT_COLUMNS} FROM store_integrations
        WHERE store_id = $1 AND integration_type = 'shipstation' FOR UPDATE`,
      [storeId]
    );
    const row = locked.rows[0];
    if (!row?.oauth_access_token_encrypted || row.oauth_rejected_at) return null;

    const current = decryptSecret(row.oauth_access_token_encrypted);
    if (current !== stale && !isLapsing(row.oauth_expires_at)) {
      return { accessToken: current, expiresAt: row.oauth_expires_at };
    }

    const tokens =
      row.oauth_refresh_token_encrypted && row.oauth_client_id
        ? await renewTokens(decryptSecret(row.oauth_refresh_token_encrypted), row.oauth_client_id, fetchImpl, client)
        : null;
    if (!tokens) {
      await client.query(
        `UPDATE store_integrations SET oauth_rejected_at = now()
          WHERE store_id = $1 AND integration_type = 'shipstation'`,
        [storeId]
      );
      console.warn(`ShipStation sign-in ended for store ${storeId}; the merchant has to reconnect`);
      return null;
    }

    await client.query(
      `UPDATE store_integrations
          SET oauth_access_token_encrypted = $2,
              oauth_refresh_token_encrypted = COALESCE($3, oauth_refresh_token_encrypted),
              oauth_expires_at = $4
        WHERE store_id = $1 AND integration_type = 'shipstation'`,
      [
        storeId,
        encryptSecret(tokens.accessToken),
        tokens.refreshToken && encryptSecret(tokens.refreshToken),
        tokens.expiresAt
      ]
    );
    return tokens;
  });

  // Thrown out here so that recording a rejection is not rolled back with it.
  if (!renewed) throw new ReconnectRequiredError();
  return renewed;
}

/**
 * Convert a row to the decrypted domain object.
 *
 * @param row - Database row.
 * @returns The integration with secrets in plaintext.
 * @throws {ShipStationKeyError} When the encryption key is unavailable.
 */
function toIntegration(row: IntegrationRow): ShipStationIntegration {
  return {
    id: row.id,
    storeId: row.store_id,
    isActive: row.is_active ?? false,
    credential: toCredential(row),
    apiSecret: row.api_secret_encrypted ? decryptSecret(row.api_secret_encrypted) : null,
    configuration: row.configuration ?? {},
    webhookToken: row.webhook_token,
    webhookId: row.webhook_id,
    webhookRegisteredAt: row.webhook_registered_at,
    autoSyncEnabled: row.auto_sync_enabled ?? false,
    autoSyncInterval: row.auto_sync_interval ?? '1hour',
    lastSyncAt: row.last_sync_at,
    syncStatus: row.sync_status,
    syncErrorMessage: row.sync_error_message
  };
}

/**
 * Load a store's ShipStation integration with credentials decrypted.
 *
 * @param storeId - Store UUID.
 * @param options - `activeOnly` restricts to enabled integrations.
 * @returns The integration, or null when the store has none.
 * @throws {ShipStationKeyError} When the encryption key is unavailable.
 */
export async function getIntegration(
  storeId: string,
  options: { activeOnly?: boolean } = {}
): Promise<ShipStationIntegration | null> {
  const row = await readRow(storeId, options);
  if (!row) {
    return null;
  }

  const integration = toIntegration(row);
  await upgradeRowEncryption(row);

  return integration;
}

/**
 * Load a store's integration as a display summary, never exposing secrets.
 *
 * Unlike {@link getIntegration}, this tolerates a missing encryption key: it reports
 * `connected: true` from the presence of the stored ciphertext without trying to read it, so the
 * admin screen can render a useful state and a clear banner rather than a 500.
 *
 * @param storeId - Store UUID.
 * @param baseUrl - Absolute origin used to build the merchant's webhook URL.
 * @returns A summary; a store with no integration row still gets a well-formed "not connected".
 */
export async function getIntegrationSummary(
  storeId: string,
  baseUrl: string
): Promise<ShipStationIntegrationSummary> {
  const row = await readRow(storeId);

  if (!row) {
    return {
      id: null,
      storeId,
      isActive: false,
      connected: false,
      method: null,
      needsReconnect: false,
      apiKeyMasked: null,
      webhookUrl: null,
      webhookRegistered: false,
      autoSyncEnabled: false,
      autoSyncInterval: '1hour',
      lastSyncAt: null,
      syncStatus: null,
      syncErrorMessage: null
    };
  }

  let apiKeyMasked: string | null = null;
  if (row.api_key_encrypted) {
    const configuredMask = row.configuration?.apiKeyMasked;
    if (typeof configuredMask === 'string') {
      apiKeyMasked = configuredMask;
    } else {
      try {
        apiKeyMasked = maskApiKey(decryptSecret(row.api_key_encrypted));
      } catch {
        apiKeyMasked = '•••• (unreadable — encryption key not configured)';
      }
    }
  }

  return {
    id: row.id,
    storeId: row.store_id,
    isActive: row.is_active ?? false,
    connected: Boolean(row.api_key_encrypted || row.oauth_access_token_encrypted),
    method: row.oauth_access_token_encrypted ? 'oauth' : row.api_key_encrypted ? 'api_key' : null,
    needsReconnect: row.oauth_rejected_at !== null,
    apiKeyMasked,
    webhookUrl: row.webhook_token ? buildWebhookUrl(baseUrl, row.webhook_token) : null,
    webhookRegistered: Boolean(row.webhook_id),
    autoSyncEnabled: row.auto_sync_enabled ?? false,
    autoSyncInterval: row.auto_sync_interval ?? '1hour',
    lastSyncAt: row.last_sync_at ? row.last_sync_at.toISOString() : null,
    syncStatus: row.sync_status,
    syncErrorMessage: row.sync_error_message
  };
}

/**
 * Build the per-store webhook URL ShipStation should be pointed at.
 *
 * The store identity lives in the path because ShipStation webhooks carry no tenant of ours
 * (audit P0-7). The token is unguessable and is only half the check — the body signature is the
 * other half, verified in `webhookSecurity.ts`.
 *
 * @param baseUrl - Absolute origin, e.g. `https://rebelshops.com`.
 * @param token - The store's webhook token.
 * @returns Absolute webhook URL.
 */
export function buildWebhookUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/api/shipstation/webhook/${token}`;
}

/**
 * The stored key, or null when there is none or it cannot be read.
 *
 * An unreadable key must not stop the merchant replacing it.
 *
 * @param row - The store's integration row, if any.
 * @returns The plaintext key, or null.
 */
function readKey(row: IntegrationRow | null): string | null {
  if (!row?.api_key_encrypted) return null;
  try {
    return decryptSecret(row.api_key_encrypted);
  } catch {
    return null;
  }
}

/** Fields accepted when a merchant connects or updates ShipStation. */
export interface SaveCredentialsInput {
  storeId: string;
  /** Plaintext API key. Replaces a sign-in. Omit to leave the stored credential unchanged. */
  apiKey?: string;
  /** Tokens from signing in. Replaces an API key. Omit to leave the stored credential unchanged. */
  oauth?: OAuthTokens;
  /** Plaintext API secret. Omit to leave unchanged. */
  apiSecret?: string;
  isActive: boolean;
  autoSyncEnabled?: boolean;
  autoSyncInterval?: string;
  /** Merged into the existing `configuration` JSONB. */
  configuration?: Record<string, unknown>;
}

/**
 * Create or update a store's ShipStation credentials, encrypted at rest.
 *
 * Always ensures the store has a webhook token, so the merchant is never shown a webhook URL that
 * does not yet exist. Routes save through `saveConnection`, which also registers the webhooks.
 *
 * @param input - Credentials and settings to persist.
 * @returns The resulting integration id and webhook token.
 * @throws {ShipStationKeyError} When the encryption key is unavailable.
 */
export async function saveCredentials(
  input: SaveCredentialsInput
): Promise<{ id: string; webhookToken: string }> {
  return db.transaction((client) => writeCredentials(client, input));
}

/**
 * The body of {@link saveCredentials}. The row is locked first, because everything the caller left out is
 * written back as it was read: an unlocked save of one setting restored a key replaced in the meantime.
 *
 * @param client - An open transaction.
 * @param input - What to save.
 * @returns The integration id and webhook token.
 */
async function writeCredentials(
  client: PoolClient,
  input: SaveCredentialsInput
): Promise<{ id: string; webhookToken: string }> {
  const existing = await readRow(input.storeId, { lockWith: client });

  const { oauth } = input;
  const encryptedApiKey = oauth
    ? null
    : input.apiKey === undefined || input.apiKey === ''
      ? existing?.api_key_encrypted ?? null
      : encryptSecret(input.apiKey);

  const encryptedApiSecret =
    input.apiSecret === undefined || input.apiSecret === ''
      ? existing?.api_secret_encrypted ?? null
      : encryptSecret(input.apiSecret);

  const webhookToken = existing?.webhook_token ?? generateToken();

  // Webhooks belong to the account behind the key. Keeping the old account's id would report a store as
  // subscribed when its new account was never asked.
  const accountMayDiffer = Boolean(oauth) || (Boolean(input.apiKey) && input.apiKey !== readKey(existing));

  // Left alone unless this save is about them: a token renewed since the read above must survive it.
  const replacesTokens = Boolean(oauth || input.apiKey);
  const tokenColumns = [
    oauth ? encryptSecret(oauth.accessToken) : null,
    oauth?.refreshToken ? encryptSecret(oauth.refreshToken) : null,
    oauth?.expiresAt ?? null,
    oauth?.clientId ?? null
  ];

  // Keep a mask in configuration so the summary endpoint can render without touching the key.
  const plaintextForMask = encryptedApiKey ? input.apiKey || decryptSecret(encryptedApiKey) : null;

  const configuration = {
    ...(existing?.configuration ?? {}),
    ...(input.configuration ?? {}),
    apiKeyMasked: plaintextForMask ? maskApiKey(plaintextForMask) : undefined
  };

  if (existing) {
    await client.query(
      `UPDATE store_integrations
          SET api_key_encrypted = $1,
              api_secret_encrypted = $2,
              configuration = $3,
              is_active = $4,
              auto_sync_enabled = $5,
              auto_sync_interval = $6,
              webhook_token = $7,
              webhook_id = CASE WHEN $9::boolean THEN NULL ELSE webhook_id END,
              webhook_registered_at = CASE WHEN $9::boolean THEN NULL ELSE webhook_registered_at END,
              oauth_access_token_encrypted = CASE WHEN $10::boolean THEN $11 ELSE oauth_access_token_encrypted END,
              oauth_refresh_token_encrypted = CASE WHEN $10::boolean THEN $12 ELSE oauth_refresh_token_encrypted END,
              oauth_expires_at = CASE WHEN $10::boolean THEN $13::timestamptz ELSE oauth_expires_at END,
              oauth_client_id = CASE WHEN $10::boolean THEN $14 ELSE oauth_client_id END,
              oauth_connected_at = CASE WHEN $10::boolean AND $11::text IS NOT NULL THEN now()
                                        WHEN $10::boolean THEN NULL ELSE oauth_connected_at END,
              oauth_rejected_at = CASE WHEN $10::boolean THEN NULL ELSE oauth_rejected_at END,
              credentials_encryption_version = 1,
              updated_at = NOW()
        WHERE id = $8`,
      [
        encryptedApiKey,
        encryptedApiSecret,
        JSON.stringify(configuration),
        input.isActive,
        input.autoSyncEnabled ?? existing.auto_sync_enabled ?? false,
        input.autoSyncInterval ?? existing.auto_sync_interval ?? '1hour',
        webhookToken,
        existing.id,
        accountMayDiffer,
        replacesTokens,
        ...tokenColumns
      ]
    );

    return { id: existing.id, webhookToken };
  }

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO store_integrations (
       store_id, integration_type, api_key_encrypted, api_secret_encrypted, configuration,
       is_active, auto_sync_enabled, auto_sync_interval, webhook_token,
       oauth_access_token_encrypted, oauth_refresh_token_encrypted, oauth_expires_at, oauth_client_id,
       oauth_connected_at, credentials_encryption_version, created_at, updated_at
     ) VALUES ($1, 'shipstation', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
               CASE WHEN $9::text IS NOT NULL THEN now() END, 1, NOW(), NOW())
     RETURNING id`,
    [
      input.storeId,
      encryptedApiKey,
      encryptedApiSecret,
      JSON.stringify(configuration),
      input.isActive,
      input.autoSyncEnabled ?? false,
      input.autoSyncInterval ?? '1hour',
      webhookToken,
      ...tokenColumns
    ]
  );

  return { id: inserted.rows[0].id, webhookToken };
}

/**
 * Remove a store's ShipStation integration.
 *
 * @param storeId - Store UUID.
 * @returns Nothing.
 */
export async function deleteIntegration(storeId: string): Promise<void> {
  await db.query(
    `DELETE FROM store_integrations WHERE store_id = $1 AND integration_type = 'shipstation'`,
    [storeId]
  );
}

/**
 * Record the outcome of a sync run against the integration row.
 *
 * @param storeId - Store UUID.
 * @param status - `running`, `completed` or `failed`.
 * @param errorMessage - Failure detail, when relevant.
 * @param on - The pool or an open transaction.
 * @returns Nothing.
 */
export async function recordSyncStatus(
  storeId: string,
  status: 'running' | 'completed' | 'failed',
  errorMessage?: string | null,
  on: Queryable = db
): Promise<void> {
  // `$1::text` in BOTH positions, and that is not decoration. Bound bare, Postgres deduces the
  // parameter as `character varying` from the assignment to `sync_status` and as `text` from the
  // comparison against an untyped literal, then refuses the statement outright:
  // `inconsistent types deduced for parameter $1 - DETAIL: text versus character varying`.
  // `recordSyncStatus(storeId, 'running')` is the first thing every manual and background sync
  // does, so this failed the run before a single page was fetched. One explicit type, used
  // consistently, is what makes the deduction unambiguous.
  await on.query(
    `UPDATE store_integrations
        SET sync_status = $1::text,
            sync_error_message = $2,
            last_sync_at = CASE WHEN $1::text = 'completed' THEN NOW() ELSE last_sync_at END,
            updated_at = NOW()
      WHERE store_id = $3 AND integration_type = 'shipstation'`,
    [status, errorMessage ?? null, storeId]
  );
}

/**
 * List stores whose ShipStation integration is active and has a stored credential.
 *
 * The audit's P0-4a: the previous implementation joined a nonexistent `integrations` table and
 * selected a nonexistent `s.name`, threw, was swallowed by a catch, and returned `[]` forever —
 * which is why `sync_logs` had zero rows. This version is checked against the live schema
 * (`store_integrations`, `stores.store_name`) and, critically, does **not** swallow errors: a
 * broken query must be visible, not silently mean "no work to do".
 *
 * @returns One entry per store eligible for scheduled sync.
 */
export async function getActiveShipStationStores(): Promise<
  Array<{ id: string; name: string; integrationId: string }>
> {
  const result = await db.query<{ id: string; name: string; integration_id: string }>(
    `SELECT s.id, s.store_name AS name, i.id AS integration_id
       FROM stores s
       JOIN store_integrations i ON i.store_id = s.id
      WHERE i.integration_type = 'shipstation'
        AND i.is_active = true
        AND i.has_credentials
      ORDER BY s.store_name`
  );

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    integrationId: row.integration_id
  }));
}
