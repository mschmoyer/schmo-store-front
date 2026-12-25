/** What the Integrations page and its cards pass between them. */

import type { IntegrationConfiguration } from '@/types/database';

/** One integration as `GET /api/admin/integrations` lists it. */
export interface Integration {
  id?: string;
  integrationType: 'shipstation' | 'stripe' | 'square' | 'paypal';
  isActive: boolean;
  hasApiKey: boolean;
  /** Connected by signing in, so there is no key. ShipStation only. */
  signedIn?: boolean;
  /** Signed in once, but the provider has since ended it. */
  needsReconnect?: boolean;
  hasApiSecret?: boolean;
  configuration: IntegrationConfiguration;
  autoSyncEnabled?: boolean;
  autoSyncInterval?: '10min' | '1hour' | '1day';
}

/** What a card asks the page to save. */
export interface IntegrationUpdateData extends Partial<Integration> {
  /** Omitted when the merchant left the field blank, which keeps the stored key. */
  apiKey?: string;
  apiSecret?: string;
}

/** What a completed save has to add to "Saved". */
export interface SaveResult {
  /** Stored, but subscribing to tracking events failed. An earlier subscription may still be working. */
  trackingUnconfirmed: boolean;
}

/** The server turned a save down and stored nothing. Its message is shown to the merchant. */
export class SaveRefused extends Error {}
