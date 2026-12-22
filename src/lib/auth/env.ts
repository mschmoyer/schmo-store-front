/**
 * What this deployment's environment allows authentication to do.
 *
 * Free of heavy imports, so pages can ask "is Google configured?" without loading an auth library.
 */

import { createHmac } from 'crypto';
import { getJwtSecret } from './jwt-secret';

/** Hosts a development database may live on. */
const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * The one origin this deployment authenticates on. Google's redirect URI, the cookie's `Secure`
 * flag and the passkey relying-party id all derive from it.
 *
 * @returns An absolute origin with no trailing slash.
 */
export function getAuthOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return new URL(configured).origin;
  return process.env.NODE_ENV === 'production' ? 'https://rebelshops.com' : 'http://localhost:3000';
}

/**
 * Whether cookies carry the `Secure` flag and `__Secure-` name prefix.
 *
 * @returns `true` whenever the deployment is served over HTTPS.
 */
export function usesSecureCookies(): boolean {
  return getAuthOrigin().startsWith('https://');
}

/**
 * Read the Google OAuth client.
 *
 * @returns The credentials, or `null` when either half is missing.
 */
export function getGoogleCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/**
 * Whether the password-free development login exists.
 *
 * Every condition must hold, and the first is not configuration: `next build` inlines `NODE_ENV` as
 * `"production"`, so in any built artefact this is constant `false` and no variable can turn it on.
 * That covers Vercel previews too. The rest guard a `next dev` pointed at a shared database.
 *
 * @returns `true` only under `next dev`, opted in, against a loopback database, off Vercel.
 */
export function isDevLoginEnabled(): boolean {
  if (process.env.NODE_ENV !== 'development') return false;
  if (process.env.ALLOW_DEV_LOGIN !== 'true') return false;
  if (process.env.VERCEL || process.env.VERCEL_ENV) return false;
  // `connection.ts` prefers these over DATABASE_URL, and both are hosted by definition.
  if (process.env.NEON_DATABASE_URL) return false;
  try {
    return LOCAL_DATABASE_HOSTS.has(new URL(process.env.DATABASE_URL ?? '').hostname);
  } catch {
    return false;
  }
}

/**
 * Derive an independent key from `JWT_SECRET`, so one purpose's key cannot be used for another.
 *
 * @param purpose - A stable label. Changing it invalidates everything made under the old one.
 * @returns 32 bytes.
 */
export function deriveKey(purpose: string): Buffer {
  return createHmac('sha256', getJwtSecret()).update(`rebelshops:${purpose}`).digest();
}

/**
 * The secret Better Auth signs cookies and OAuth state with.
 *
 * @returns A hex string.
 */
export function getAuthSecret(): string {
  return deriveKey('auth/v1').toString('hex');
}
