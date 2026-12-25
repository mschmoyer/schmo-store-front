/**
 * Better Auth as the authorization server for `/mcp`.
 *
 * Only five of the library's endpoints are routed, each in its own file: authorize, token, revoke, the
 * keys and the discovery documents. It has over twenty, and the rest manage clients and consents. Consent
 * above all: ours is the one that asks for a second factor, so theirs would be a way around it.
 */

import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { mcp } from '@better-auth/mcp';
import { jwt } from 'better-auth/plugins';
import { db } from '@/lib/database/connection';
import { ALL_SCOPES } from '@/lib/mcp/scopes';
import { getAuthOrigin } from '../env';
import { CONNECTION_DAYS, hashToken } from './tokens';

/** What lets an app stay connected without asking again. Never shown: it is not a permission. */
export const OFFLINE_ACCESS = 'offline_access';

/** Ten minutes. Every call is checked against the database as well, so this only bounds a stolen token. */
const ACCESS_TOKEN_SECONDS = 10 * 60;

/** Long enough to set up a first second factor, which can mean a trip to Google, and come back. */
const CONSENT_PAGE_SECONDS = 30 * 60;

const DAY_SECONDS = 24 * 60 * 60;

/**
 * The server's address, and the audience of every token.
 *
 * @returns An absolute URL. Permanent: an app keeps the one it was given.
 */
export function mcpResource(): string {
  return `${getAuthOrigin()}/mcp`;
}

/**
 * Where an app learns how to sign in, for `WWW-Authenticate`.
 *
 * @returns An absolute URL.
 */
export function protectedResourceMetadataUrl(): string {
  return `${getAuthOrigin()}/.well-known/oauth-protected-resource/mcp`;
}

/**
 * Whether an app's document may be fetched.
 *
 * The token endpoint takes a `client_id` from anybody, so without this it would fetch any public address a
 * stranger names, and keep a row for it. Only a signed-in person can introduce an app we do not know.
 */
async function mayFetchDocument(clientId: string, context: { path?: string }): Promise<boolean> {
  if (context.path === '/oauth2/authorize') return true;
  return (await db.query('SELECT 1 FROM "oauthClient" WHERE "clientId" = $1', [clientId])).rows.length > 0;
}

/**
 * The plugins, for the Better Auth config.
 *
 * @returns JWT signing, the OAuth server, and client metadata documents.
 */
export function oauthPlugins() {
  return [
    // Otherwise it signs session tokens with the same key as access tokens, and hands them out in a header.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: '/login',
      consentPage: '/oauth/consent',
      signedQueryExpiresIn: CONSENT_PAGE_SECONDS,
      resource: mcpResource(),
      scopes: [OFFLINE_ACCESS, ...ALL_SCOPES],
      grantTypes: ['authorization_code', 'refresh_token'],
      // Open registration is off, so no app ever has a shared secret to send.
      advertisedMetadata: { token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'] },
      accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
      // As long as the connection, so the end date a merchant is shown is the real one.
      refreshTokenExpiresIn: CONNECTION_DAYS * DAY_SECONDS,
      // The default lets a used refresh token work again for 30 seconds, for whoever replays it.
      refreshTokenReuseInterval: 0,
      storeTokens: { hash: async (token) => hashToken(token) },
    }),
    cimd({
      // Pins DNS, refuses private addresses and never follows a redirect.
      fetchClientMetadataResource,
      metadataProfile: 'mcp-2026-07-28' as const,
      isMetadataDocumentUrlAllowed: mayFetchDocument,
      // Documents are re-read hourly. If Claude's site is down, connected apps carry on with the last copy.
      metadataStaleIfError: DAY_SECONDS,
    }),
  ];
}
