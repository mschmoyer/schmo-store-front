/**
 * The request an app came with, as the library signed it.
 *
 * The library checks the app and its return address, then sends the browser to the consent page with the
 * whole request in the address, signed and dated. Nothing on that page or in the answer is taken from
 * anywhere else, so an edited address is refused rather than half believed.
 */

import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import { db } from '@/lib/database/connection';
import { isMcpScope, type McpScope } from '@/lib/mcp/scopes';
import { getAuth } from '../auth';
import { safeReturnPath } from '../request-origin';
import { appHost, appName, isRecognisedApp, returnAddress, type ReturnAddress } from './apps';

/** Where an app's request starts. */
export const AUTHORIZE_PATH = '/api/auth/oauth2/authorize';

/** Where the merchant answers it. */
export const CONSENT_PATH = '/oauth/consent';

/** Added to the address on the way back from Google during two-step setup. It was never signed. */
const STEP_UP_PARAM = 'two-step';

/** An app asking to connect. */
export interface AppRequest {
  /** Exactly what was signed, to send back with the answer. */
  query: string;
  clientId: string;
  /** What it calls itself, cleaned up. */
  name: string;
  host: string;
  recognised: boolean;
  /** Permissions asked for. Never `offline_access`, which is not one. */
  scopes: McpScope[];
  redirectUri: string;
  returnsTo: ReturnAddress;
}

/**
 * Read a consent page address.
 *
 * @param search - Its query string.
 * @returns The request, or `null` when it was edited, has run out, or names an app that is gone.
 */
export async function readAppRequest(search: string): Promise<AppRequest | null> {
  const params = new URLSearchParams(search);
  params.delete(STEP_UP_PARAM);
  const query = params.toString();
  const { secret } = await getAuth().$context;
  if (!(await verifyOAuthQueryParams(query, secret))) return null;

  const clientId = params.get('client_id');
  const redirectUri = params.get('redirect_uri');
  if (!clientId || !redirectUri) return null;
  // The name comes from the row. Asking the library for it could fetch the app's site again.
  const { rows } = await db.query<{ name: string | null }>(
    'SELECT name FROM "oauthClient" WHERE "clientId" = $1 AND disabled IS NOT TRUE',
    [clientId]
  );
  if (!rows[0]) return null;

  return {
    query,
    clientId,
    name: appName(rows[0].name),
    host: appHost(clientId),
    recognised: isRecognisedApp(clientId),
    scopes: [...new Set((params.get('scope') ?? '').split(' '))].filter(isMcpScope),
    redirectUri,
    returnsTo: returnAddress(redirectUri),
  };
}

/**
 * Where a brand new account should land.
 *
 * Usually the wizard, since they have no store. Someone who signed up because an app sent them goes back
 * to that request instead, where they are told to create a store first; the wizard would never mention it.
 *
 * @param next - The caller-supplied return path.
 * @returns A same-site path.
 */
export function newAccountPath(next: unknown): string {
  const path = safeReturnPath(next, '/');
  const isAppRequest = [AUTHORIZE_PATH, CONSENT_PATH].some((start) => path.startsWith(`${start}?`));
  return isAppRequest ? path : '/api/onboarding/account';
}
