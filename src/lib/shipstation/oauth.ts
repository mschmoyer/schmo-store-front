/**
 * Signing in to ShipStation: the OAuth conversation, and nothing about where tokens are kept.
 *
 * Authorization code with PKCE, as ShipStation's MCP server advertises it. There is no app to set up in
 * advance and no secret to configure: we register ourselves the first time a deployment needs to.
 *
 * `credentials.ts` stores and renews what this obtains.
 */

import { createHash } from 'node:crypto';
import {
  OAuthError,
  RegistrationRejectedError,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
  type AuthorizationServerMetadata,
  type OAuthTokens as TokenResponse,
} from '@modelcontextprotocol/client';
import { getAuthOrigin } from '@/lib/auth/env';
import { db, type Queryable } from '@/lib/database/connection';
import { shipStationMcpUrl } from './baseUrl';
import { generateToken } from './crypto';

/** `offline` is what earns a refresh token, and so what keeps orders flowing after the first hour. */
const SCOPE = 'offline shipstation-mcp:all';

/** Long enough to find a password and a second factor. */
const ATTEMPT_MINUTES = 20;

/** Someone is waiting on every call here, or an order is. */
const CALL_TIMEOUT_MS = 10_000;

/** Where a sign-in was started, and so where it returns to. */
export type ReturnTo = 'admin' | 'onboarding';

/** What signing in, or renewing, produced. */
export interface OAuthTokens {
  accessToken: string;
  /** Null when ShipStation gave none. The merchant then has to sign in again when the token lapses. */
  refreshToken: string | null;
  /** Null when ShipStation did not say. */
  expiresAt: Date | null;
  /** The registration the tokens belong to. */
  clientId: string;
}

/** A sign-in that came back, not yet turned into tokens. */
export interface SignInAttempt {
  storeId: string;
  /** Too late to use. Only good for knowing where to send them. */
  expired: boolean;
  clientId: string;
  codeVerifier: string;
  returnTo: ReturnTo;
}

/**
 * Where ShipStation sends the merchant back to.
 *
 * @returns An absolute URL on the one origin whose session cookie we can read.
 */
export function shipStationRedirectUri(): string {
  return `${getAuthOrigin()}/api/shipstation/oauth/callback`;
}

/** ShipStation will not let this address sign merchants in. Trying again cannot help. */
export class SignInNotApprovedError extends Error {
  constructor(cause: unknown) {
    super(`ShipStation has not approved ${shipStationRedirectUri()}`, { cause });
    this.name = 'SignInNotApprovedError';
  }
}

/**
 * Give every call a deadline.
 *
 * @param fetchImpl - The `fetch` to wrap.
 * @returns A `fetch` that aborts on its own.
 */
function impatient(fetchImpl: typeof fetch): (url: string | URL, init?: RequestInit) => Promise<Response> {
  return (url, init) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
}

/**
 * Ask ShipStation where its sign-in lives.
 *
 * @param fetchFn - Reaches ShipStation.
 * @returns The authorization server's address and metadata.
 * @throws When it publishes none.
 */
async function discover(
  fetchFn: ReturnType<typeof impatient>
): Promise<{ server: string; metadata: AuthorizationServerMetadata }> {
  const found = await discoverOAuthServerInfo(shipStationMcpUrl(), { fetchFn });
  if (!found.authorizationServerMetadata) throw new Error('ShipStation published no sign-in details');
  return { server: found.authorizationServerUrl, metadata: found.authorizationServerMetadata };
}

/**
 * Our client id at ShipStation, registering for one if this deployment has none.
 *
 * Also registers again for someone whose last try never came back. If ShipStation has dropped our
 * registration it says so on its own page and we are never told, so without this every merchant would be
 * sent to the same dead end for good.
 *
 * @param userId - Who is signing in.
 * @param server - Authorization server address.
 * @param metadata - Its metadata.
 * @param fetchFn - Reaches ShipStation.
 * @returns The client id.
 */
async function clientIdFor(
  userId: string,
  server: string,
  metadata: AuthorizationServerMetadata,
  fetchFn: ReturnType<typeof impatient>
): Promise<string> {
  const key = [metadata.issuer, shipStationRedirectUri()];
  const found = await db.query<{ client_id: string; suspect: boolean }>(
    `SELECT c.client_id,
            EXISTS (SELECT 1 FROM shipstation_oauth_attempts a
                     WHERE a.client_id = c.client_id AND a.user_id = $3) AS suspect
       FROM shipstation_oauth_clients c WHERE c.issuer = $1 AND c.redirect_uri = $2`,
    [...key, userId]
  );
  const known = found.rows[0];
  if (known && !known.suspect) return known.client_id;

  const registered = await registerClient(server, {
    metadata,
    fetchFn,
    scope: SCOPE,
    clientMetadata: {
      client_name: 'RebelShops',
      client_uri: getAuthOrigin(),
      redirect_uris: [shipStationRedirectUri()],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
  }).catch((error: unknown) => {
    const refused = error instanceof RegistrationRejectedError && error.body.includes('invalid_redirect_uri');
    throw refused ? new SignInNotApprovedError(error) : error;
  });
  // Two merchants can get here at once. Both registrations work; keep the first, unless it is the one
  // being replaced.
  const kept = await db.query<{ client_id: string }>(
    `INSERT INTO shipstation_oauth_clients AS c (issuer, redirect_uri, client_id) VALUES ($1, $2, $3)
     ON CONFLICT (issuer, redirect_uri) DO UPDATE
       SET client_id = CASE WHEN c.client_id = $4::text THEN EXCLUDED.client_id ELSE c.client_id END,
           registered_at = CASE WHEN c.client_id = $4::text THEN now() ELSE c.registered_at END
     RETURNING client_id`,
    [...key, registered.client_id, known?.client_id ?? null]
  );
  return kept.rows[0].client_id;
}

/**
 * Ask ShipStation whether this deployment may sign merchants in, by registering with it.
 *
 * @param userId - The operator asking.
 * @param fetchImpl - Reaches ShipStation. Injected by tests.
 * @throws {SignInNotApprovedError} When it says no.
 */
export async function confirmSignInApproved(userId: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const fetchFn = impatient(fetchImpl);
  const { server, metadata } = await discover(fetchFn);
  await clientIdFor(userId, server, metadata, fetchFn);
}

/**
 * Hash a `state` value, so the table does not hold anything that could complete a sign-in.
 *
 * @param state - The value sent to ShipStation.
 * @returns A hex digest.
 */
function hashState(state: string): string {
  return createHash('sha256').update(state).digest('hex');
}

/**
 * Begin a sign-in. The caller checks who may connect this store.
 *
 * @param input - The store, who is connecting it, and where to return them.
 * @param fetchImpl - Reaches ShipStation. Injected by tests.
 * @returns The ShipStation address to send the browser to.
 */
export async function startSignIn(
  input: { storeId: string; userId: string; returnTo: ReturnTo },
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const fetchFn = impatient(fetchImpl);
  const { server, metadata } = await discover(fetchFn);
  const clientId = await clientIdFor(input.userId, server, metadata, fetchFn);

  const state = generateToken();
  const { authorizationUrl, codeVerifier } = await startAuthorization(server, {
    metadata,
    clientInformation: { client_id: clientId },
    redirectUrl: shipStationRedirectUri(),
    scope: SCOPE,
    state,
    resource: shipStationMcpUrl(),
  });

  await db.query(
    `INSERT INTO shipstation_oauth_attempts
       (state_hash, store_id, user_id, client_id, code_verifier, return_to, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(mins => $7))`,
    [hashState(state), input.storeId, input.userId, clientId, codeVerifier, input.returnTo, ATTEMPT_MINUTES]
  );
  return authorizationUrl.href;
}

/**
 * Take a returning sign-in, once.
 *
 * Matching the user is what stops someone finishing their own sign-in in another merchant's browser,
 * which would send that merchant's orders to them.
 *
 * @param state - As ShipStation returned it.
 * @param userId - Whose browser this is.
 * @returns The attempt, or null when it is unknown, used, someone else's, or for a store they no longer own.
 */
export async function claimSignIn(state: string, userId: string): Promise<SignInAttempt | null> {
  const claimed = await db.query<{
    store_id: string;
    client_id: string;
    code_verifier: string;
    return_to: ReturnTo;
    expired: boolean;
  }>(
    `DELETE FROM shipstation_oauth_attempts a
      USING stores s
      WHERE a.state_hash = $1 AND a.user_id = $2 AND s.id = a.store_id AND s.owner_id = a.user_id
      RETURNING a.store_id, a.client_id, a.code_verifier, a.return_to, a.expires_at <= now() AS expired`,
    [hashState(state), userId]
  );
  const row = claimed.rows[0];
  return row
    ? {
        storeId: row.store_id,
        expired: row.expired,
        clientId: row.client_id,
        codeVerifier: row.code_verifier,
        returnTo: row.return_to,
      }
    : null;
}

/**
 * Convert a token response.
 *
 * @param response - From ShipStation.
 * @param clientId - The registration it was issued to.
 * @returns The tokens.
 */
function toTokens(response: TokenResponse, clientId: string): OAuthTokens {
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token ?? null,
    expiresAt:
      response.expires_in === undefined ? null : new Date(Date.now() + Number(response.expires_in) * 1000),
    clientId,
  };
}

/**
 * Forget a registration ShipStation no longer knows, so the next sign-in makes a new one.
 *
 * @param error - What a token request failed with.
 * @param clientId - The registration it used.
 * @param on - The pool or an open transaction.
 */
async function forgetUnknownClient(error: unknown, clientId: string, on: Queryable = db): Promise<void> {
  if (OAuthError.isInstance(error) && error.code === 'invalid_client') {
    await on.query('DELETE FROM shipstation_oauth_clients WHERE client_id = $1', [clientId]);
  }
}

/**
 * Exchange the code a merchant came back with for tokens.
 *
 * @param attempt - From {@link claimSignIn}.
 * @param response - `code` and `iss` as ShipStation returned them. A wrong `iss` is refused before the
 *   code is sent anywhere.
 * @param fetchImpl - Reaches ShipStation. Injected by tests.
 * @returns The tokens.
 */
export async function redeemCode(
  attempt: SignInAttempt,
  response: { code: string; iss: string | undefined },
  fetchImpl: typeof fetch = fetch
): Promise<OAuthTokens> {
  const fetchFn = impatient(fetchImpl);
  const { server, metadata } = await discover(fetchFn);
  try {
    const tokens = await exchangeAuthorization(server, {
      metadata,
      clientInformation: { client_id: attempt.clientId },
      authorizationCode: response.code,
      iss: response.iss,
      codeVerifier: attempt.codeVerifier,
      redirectUri: shipStationRedirectUri(),
      resource: shipStationMcpUrl(),
      fetchFn,
    });
    return toTokens(tokens, attempt.clientId);
  } catch (error) {
    await forgetUnknownClient(error, attempt.clientId);
    throw error;
  }
}

/**
 * Exchange a refresh token for new tokens.
 *
 * @param refreshToken - The current one. It may stop working once this succeeds.
 * @param clientId - The registration it was issued to.
 * @param fetchImpl - Reaches ShipStation.
 * @param on - The transaction holding the store's row, which must not wait for a second connection.
 * @returns The new tokens, or null when ShipStation says this sign-in is over.
 * @throws When ShipStation could not be asked, which says nothing about the sign-in.
 */
export async function renewTokens(
  refreshToken: string,
  clientId: string,
  fetchImpl: typeof fetch,
  on: Queryable
): Promise<OAuthTokens | null> {
  const fetchFn = impatient(fetchImpl);
  const { server, metadata } = await discover(fetchFn);
  try {
    const tokens = await refreshAuthorization(server, {
      metadata,
      clientInformation: { client_id: clientId },
      refreshToken,
      resource: shipStationMcpUrl(),
      fetchFn,
    });
    return toTokens(tokens, clientId);
  } catch (error) {
    await forgetUnknownClient(error, clientId, on);
    const over = ['invalid_grant', 'invalid_client', 'unauthorized_client'];
    if (OAuthError.isInstance(error) && over.includes(error.code)) return null;
    throw error;
  }
}
