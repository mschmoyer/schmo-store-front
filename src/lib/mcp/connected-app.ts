/** What `GET /api/admin/connected-apps` sends. Types only, so screens can share them. */

import type { McpScope } from './scopes';

/** One thing an app did. */
export interface ConnectedAppCall {
  /** The tool's title, in words. */
  tool: string;
  outcome: 'ok' | 'refused' | 'error';
  /** Admin link to what it changed, if anything. */
  href: string | null;
  /** ISO time. */
  at: string;
}

/** One live connection. */
export interface ConnectedApp {
  id: string;
  /** The app's own claim about its name. */
  name: string;
  /** Where the app comes from, which it cannot fake. */
  host: string;
  /** Claude's or ChatGPT's own address. */
  recognised: boolean;
  scopes: McpScope[];
  stores: { id: string; name: string }[];
  connectedAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  recentCalls: ConnectedAppCall[];
}

/** The whole answer. */
export interface ConnectedApps {
  /** Whether this person may connect an app. False hides every mention of it. */
  available: boolean;
  apps: ConnectedApp[];
}
