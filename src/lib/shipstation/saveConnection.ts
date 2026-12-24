/**
 * Saving a merchant's ShipStation connection: the one path every screen uses.
 *
 * Three routes each repeated these steps, and the one behind the settings card missed the last. A key
 * replaced there got no webhooks from its account, so tracking waited for the next sync.
 */

import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { saveCredentials, type SaveCredentialsInput } from './credentials';
import {
  registerStoreWebhook,
  type RegistrationNetworkOptions,
  type WebhookRegistrationResult,
} from './webhookRegistration';

/**
 * Someone is waiting, and the key is already stored. The client's usual patience (four tries of 20
 * seconds, per call) could outlast the request, and a save whose answer is lost reads as a failed one.
 */
const WHILE_THEY_WAIT = { maxAttempts: 2, timeoutMs: 8_000, maxDelayMs: 2_000 } as const;

/** Who is saving, and where ShipStation should send events. */
export interface SaveConnectionContext {
  userId: string;
  /** The request's headers, for the account activity log. */
  headers: Headers;
  /** Absolute public origin of this deployment. */
  baseUrl: string;
  /** Injected network primitives, for tests. */
  network?: RegistrationNetworkOptions;
}

/**
 * Store a key or the settings around it, log it, and subscribe the store to tracking events.
 *
 * Subscribes on every save, not only when the key changed: it is idempotent, and it is how a store that
 * missed out gets another try. The caller checks who may do this.
 *
 * @param input - Credentials and settings to persist.
 * @param context - Who is saving, and where ShipStation should send events.
 * @returns How subscribing went, or null when the integration is switched off. Failing to subscribe never
 *   fails the save, so callers report it beside the saved key.
 * @throws {ShipStationKeyError} When the encryption key is unavailable. Nothing was stored.
 */
export async function saveConnection(
  input: SaveCredentialsInput,
  { userId, headers, baseUrl, network }: SaveConnectionContext
): Promise<WebhookRegistrationResult | null> {
  await saveCredentials(input);
  await recordAuthEvent(userId, 'shipstation_credentials_changed', sourceOf(headers));
  if (!input.isActive) return null;

  const registration = await registerStoreWebhook(input.storeId, baseUrl, { ...WHILE_THEY_WAIT, ...network });
  if (!registration.ok) {
    console.warn(`ShipStation webhooks not registered for store ${input.storeId}:`, registration.error);
  }
  return registration;
}
