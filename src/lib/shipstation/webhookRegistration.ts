/**
 * Subscribing our webhook endpoint with ShipStation.
 *
 * Audit P0-8: the webhook handler was well-built dead code, because nothing in the product ever
 * called `POST /v2/environment/webhooks` to tell ShipStation where to send events. This module is
 * that call.
 *
 * The registration carries two things ShipStation replays on every delivery:
 *
 * - the per-store URL (`/api/shipstation/webhook/<token>`), which is how an event arrives with a
 *   tenant attached at all, and
 * - a custom `x-rebelshops-webhook-secret` header, which the contract explicitly supports
 *   (`create_webhook_request_body.headers`) and which is the credential the receiver checks.
 *
 * Registration is idempotent: a subscription for the same URL and event is reused rather than
 * duplicated, so saving a key twice does not get two deliveries per event.
 */

import { publicMessage } from '@/lib/api/AdminApiError';
import type { NextRequest } from 'next/server';
import { db } from '@/lib/database/connection';
import { shipStationFetch, type ShipStationFetchOptions } from './client';
import type { ShipStationCredential } from './credential';
import { buildWebhookUrl, getIntegration } from './credentials';
import {
  WEBHOOK_SECRET_HEADER,
  getOrCreateWebhookSecret,
  getOrCreateWebhookToken
} from './webhookSecurity';

/**
 * Events that mean an order's tracking may have changed: a label bought in ShipStation, and an order
 * marked shipped without one. The receiver treats any of them as "go and look".
 */
export const WEBHOOK_EVENTS = ['label_created_v2', 'fulfillment_shipped_v2'] as const;

/** Outcome of a registration attempt. */
export interface WebhookRegistrationResult {
  ok: boolean;
  webhookId?: string;
  webhookUrl?: string;
  /** True when an existing matching subscription was reused. */
  reused?: boolean;
  error?: string;
}

/** Injected network primitives, for tests. */
export type RegistrationNetworkOptions = Pick<
  ShipStationFetchOptions,
  'fetchImpl' | 'sleepImpl' | 'randomImpl' | 'maxAttempts' | 'baseDelayMs' | 'maxDelayMs' | 'timeoutMs'
>;

/** A webhook as ShipStation reports it. */
interface RemoteWebhook {
  webhook_id?: string;
  url?: string;
  event?: string;
}

/**
 * The public origin webhook URLs are built from.
 *
 * @param request - Incoming request, used as a last resort in local development.
 * @returns Absolute origin with no trailing slash.
 */
export function webhookBaseUrl(request: NextRequest): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.NEXT_PUBLIC_BASE_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined);

  return (configured ?? request.nextUrl.origin).replace(/\/+$/, '');
}

/**
 * Subscribe the store to every event in {@link WEBHOOK_EVENTS}, reusing any it already has.
 *
 * @param storeId - Store UUID.
 * @param baseUrl - Absolute public origin of this deployment.
 * @param network - Injected network primitives, for tests.
 * @returns The subscription result. Never throws, so callers can report it beside a saved key.
 */
export async function registerStoreWebhook(
  storeId: string,
  baseUrl: string,
  network: RegistrationNetworkOptions = {}
): Promise<WebhookRegistrationResult> {
  try {
    const integration = await getIntegration(storeId, { activeOnly: true });
    if (!integration?.credential) {
      return { ok: false, error: 'No active ShipStation integration for this store' };
    }
    const { credential } = integration;

    if (!/^https:\/\//i.test(baseUrl)) {
      // ShipStation will not deliver to a non-HTTPS endpoint, and neither should we ask it to.
      return {
        ok: false,
        error: `Webhook registration needs an https:// public URL; got "${baseUrl}". Set NEXT_PUBLIC_APP_URL.`
      };
    }

    const url = buildWebhookUrl(baseUrl, await getOrCreateWebhookToken(storeId));
    const secret = await getOrCreateWebhookSecret(storeId);

    const existing = await listWebhooks(credential, network);
    // Creating without knowing what is there would duplicate every subscription on each save.
    if (!existing.ok) return { ok: false, error: existing.error };

    let firstId: string | undefined;
    let created = 0;

    for (const event of WEBHOOK_EVENTS) {
      let id = existing.hooks.find((hook) => hook.url === url && hook.event === event)?.webhook_id;
      if (!id) {
        const response = await shipStationFetch<RemoteWebhook>('/v2/environment/webhooks', {
          credential,
          method: 'POST',
          body: {
            name: 'RebelShops tracking updates',
            event,
            url,
            headers: [{ key: WEBHOOK_SECRET_HEADER, value: secret }]
          },
          operation: `create ${event} webhook`,
          ...network
        });
        if (!response.ok) return { ok: false, error: response.error };
        id = response.data.webhook_id;
        if (!id) {
          return { ok: false, error: 'ShipStation accepted the webhook but returned no webhook_id' };
        }
        created++;
      }
      firstId ??= String(id);
    }

    if (firstId) await persistRegistration(storeId, firstId);
    return { ok: true, webhookId: firstId, webhookUrl: url, reused: created === 0 };
  } catch (error) {
    console.error(`ShipStation webhook registration failed for store ${storeId}:`, error);
    return { ok: false, error: publicMessage(error, 'Webhook registration failed') };
  }
}

/**
 * List the account's webhooks.
 *
 * @param credential - The store's ShipStation credential.
 * @param network - Injected network primitives.
 * @returns The subscriptions, or why they could not be read.
 */
async function listWebhooks(
  credential: ShipStationCredential,
  network: RegistrationNetworkOptions
): Promise<{ ok: true; hooks: RemoteWebhook[] } | { ok: false; error: string }> {
  const response = await shipStationFetch<{ webhooks?: RemoteWebhook[] } | RemoteWebhook[]>(
    '/v2/environment/webhooks',
    { credential, operation: 'list webhooks', ...network }
  );
  if (!response.ok) return { ok: false, error: response.error };
  return {
    ok: true,
    hooks: Array.isArray(response.data) ? response.data : (response.data.webhooks ?? [])
  };
}

/**
 * Record a successful subscription against the integration row.
 *
 * @param storeId - Store UUID.
 * @param webhookId - ShipStation's webhook id.
 * @returns Nothing.
 */
async function persistRegistration(storeId: string, webhookId: string): Promise<void> {
  await db.query(
    `UPDATE store_integrations
        SET webhook_id = $1, webhook_registered_at = NOW(), updated_at = NOW()
      WHERE store_id = $2 AND integration_type = 'shipstation'`,
    [webhookId, storeId]
  );
}

/**
 * Remove a store's webhook subscription from ShipStation.
 *
 * @param storeId - Store UUID.
 * @param network - Injected network primitives, for tests.
 * @returns Whether the subscription was removed.
 */
export async function unregisterStoreWebhook(
  storeId: string,
  network: RegistrationNetworkOptions = {}
): Promise<{ ok: boolean; error?: string }> {
  const integration = await getIntegration(storeId);
  if (!integration?.credential) {
    return { ok: true };
  }
  const { credential } = integration;

  // By URL rather than by stored id: there is one subscription per event and only one id column.
  const token = await getOrCreateWebhookToken(storeId);
  const existing = await listWebhooks(credential, network);
  if (!existing.ok) return { ok: false, error: existing.error };

  for (const hook of existing.hooks) {
    if (!hook.webhook_id || !hook.url?.endsWith(`/api/shipstation/webhook/${token}`)) continue;
    const response = await shipStationFetch(
      `/v2/environment/webhooks/${encodeURIComponent(hook.webhook_id)}`,
      { credential, method: 'DELETE', operation: 'delete webhook', ...network }
    );
    // A 404 means it is already gone, which is the state we wanted.
    if (!response.ok && response.status !== 404) {
      return { ok: false, error: response.error };
    }
  }

  await db.query(
    `UPDATE store_integrations
        SET webhook_id = NULL, webhook_registered_at = NULL, updated_at = NOW()
      WHERE store_id = $1 AND integration_type = 'shipstation'`,
    [storeId]
  );

  return { ok: true };
}
