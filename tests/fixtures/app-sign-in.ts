/**
 * People, apps and the steps of connecting them, for tests that run the real sign-in against a real Postgres.
 *
 * Only two things are faked, both by the test file: the feature switches, and the one function that fetches
 * an app's document from its website.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { GET as authorizeRoute } from '@/app/api/auth/oauth2/authorize/route';
import { POST as tokenRoute } from '@/app/api/auth/oauth2/token/route';
import { POST as consentRoute } from '@/app/api/oauth/consent/route';
import { sessionCookieName, setSessionCookie } from '@/lib/auth/session-cookie';
import { db } from '@/lib/database/connection';

export const ORIGIN = 'http://localhost:3000';
export const RESOURCE = `${ORIGIN}/mcp`;
export const READ = ['orders:read', 'products:read', 'reports:read'];

export const isLocalDatabase = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');

/**
 * The secret this database's signing key is encrypted with.
 *
 * Tests share a developer's database, and with it that key. One made here under a secret of our own would
 * be picked up by their dev server, which could not read it and would stop signing anybody in.
 */
function databaseSecret(): string {
  const file = path.join(process.cwd(), '.env.local');
  const match = existsSync(file) ? /^JWT_SECRET=["']?([^"'\n]+)/m.exec(readFileSync(file, 'utf8')) : null;
  return match?.[1].trim() ?? 'only-for-databases-that-tests-made-themselves';
}

process.env.JWT_SECRET ??= databaseSecret();
process.env.NEXT_PUBLIC_APP_URL = ORIGIN;

const userIds: string[] = [];
const clientIds: string[] = [];

/** Somebody signed in. */
export interface Person {
  id: string;
  email: string;
  cookie: string;
  storeIds: string[];
}

/**
 * Create a signed-in merchant.
 *
 * @param options - How many `stores` they own (one), and whether they passed a second factor just now (yes).
 * @returns The person.
 */
export async function person({ stores = 1, mfa = true } = {}): Promise<Person> {
  const id = randomUUID();
  const email = `app-${id}@example.test`;
  userIds.push(id);
  await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'A', 'P')`, [id, email]);
  const storeIds = Array.from({ length: stores }, () => randomUUID());
  for (const [index, storeId] of storeIds.entries()) {
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, created_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
      [storeId, id, `Shop ${index + 1}`, `app-${storeId}`, index]
    );
  }
  return { id, email, storeIds, cookie: await openSession(id, mfa) };
}

/**
 * Sign somebody in on one more browser.
 *
 * @param userId - Who.
 * @param mfa - Whether it passed a second factor just now.
 * @returns Its `Cookie` header.
 */
export async function openSession(userId: string, mfa = false): Promise<string> {
  const token = randomUUID();
  await db.query(
    `INSERT INTO auth_sessions (user_id, token, expires_at, mfa_verified_at)
     VALUES ($1, $2, now() + interval '1 day', CASE WHEN $3 THEN now() END)`,
    [userId, token, mfa]
  );
  const response = setSessionCookie(NextResponse.json({}), token);
  return `${sessionCookieName()}=${encodeURIComponent(response.cookies.get(sessionCookieName())?.value ?? '')}`;
}

/** An app's document, as its website serves it. */
export type AppDocument = Record<string, unknown> & { client_id: string; redirect_uris: string[] };

/** What each app's website answers. Read by the fake transport. */
export const websites = new Map<string, AppDocument | Error>();

/**
 * The transport to give the library in place of `fetchClientMetadataResource`.
 *
 * @param input - The address it wants.
 * @returns The document at that address, or 404.
 */
export async function fetchFromWebsites(input: RequestInfo | URL): Promise<Response> {
  const page = websites.get(input instanceof Request ? input.url : String(input));
  if (page instanceof Error) throw page;
  return page ? Response.json(page) : new Response('Not found', { status: 404 });
}

/**
 * Publish a document for a new app.
 *
 * @param changes - Anything different from a plain desktop app.
 * @returns The document.
 */
export function app(changes: Partial<AppDocument> = {}): AppDocument {
  const clientId = `https://${randomBytes(5).toString('hex')}.apps-for-tests.com/client.json`;
  const document: AppDocument = {
    client_id: clientId,
    client_name: 'Claude',
    redirect_uris: ['http://127.0.0.1:4100/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'native',
    ...changes,
  };
  clientIds.push(document.client_id);
  websites.set(document.client_id, document);
  return document;
}

/** What an app keeps while the merchant decides. */
export interface Attempt {
  app: AppDocument;
  verifier: string;
  redirectUri: string;
}

/**
 * Send a browser to the authorize address.
 *
 * @param who - Whose browser, or `null` for one that is not signed in.
 * @param client - The app.
 * @param changes - Parameters to change, or to leave out with `null`.
 * @returns Where the browser is sent, and what `exchange` needs.
 */
export async function authorize(
  who: Pick<Person, 'cookie'> | null,
  client: AppDocument,
  changes: Record<string, string | null> = {}
): Promise<Attempt & { status: number; location: string }> {
  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: client.redirect_uris[0],
    scope: ['offline_access', ...READ].join(' '),
    state: 'state-of-the-app',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: RESOURCE,
  });
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) params.delete(name);
    else params.set(name, value);
  }
  const response = await authorizeRoute(
    new Request(`${ORIGIN}/api/auth/oauth2/authorize?${params}`, { headers: who ? { cookie: who.cookie } : {} })
  );
  return {
    app: client,
    verifier,
    redirectUri: params.get('redirect_uri') ?? '',
    status: response.status,
    location: response.headers.get('location') ?? '',
  };
}

/** What the consent page posts. */
export interface Answer {
  query?: string;
  accept?: boolean;
  scopes?: string[];
  stores?: string[];
}

/**
 * Answer on the consent page.
 *
 * @param who - The merchant.
 * @param location - The consent page's address.
 * @param answer - Yes to everything the first store and the read permissions cover, unless changed.
 * @param headers - Defaults to what a browser on our own page sends.
 * @returns The status and the body.
 */
export async function consent(
  who: Person,
  location: string,
  answer: Answer = {},
  headers: Record<string, string> = { origin: ORIGIN }
): Promise<{ status: number; code?: string; error?: string; url: string }> {
  const response = await consentRoute(
    new NextRequest(`${ORIGIN}/api/oauth/consent`, {
      method: 'POST',
      headers: { host: 'localhost:3000', cookie: who.cookie, ...headers },
      body: JSON.stringify({
        query: new URL(location).search.slice(1),
        accept: true,
        scopes: READ,
        stores: who.storeIds.slice(0, 1),
        ...answer,
      }),
    })
  );
  const body = (await response.json()) as { data?: { url: string }; code?: string; error?: string };
  return { status: response.status, code: body.code, error: body.error, url: body.data?.url ?? '' };
}

/** What the token endpoint answers. */
export interface Tokens {
  status: number;
  access_token: string;
  refresh_token: string;
  scope: string;
  error?: string;
}

/**
 * Call the token endpoint as an app's server does: a form, no cookie, somebody else's origin.
 *
 * @param client - The app.
 * @param form - The rest of the form. `null` leaves a field out.
 * @returns The answer.
 */
export async function askForTokens(client: AppDocument, form: Record<string, string | null>): Promise<Tokens> {
  const fields = Object.entries({ client_id: client.client_id, resource: RESOURCE, ...form });
  const response = await tokenRoute(
    new Request(`${ORIGIN}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://claude.ai' },
      body: new URLSearchParams(fields.filter((field): field is [string, string] => field[1] !== null)),
    })
  );
  return { status: response.status, ...((await response.json()) as Omit<Tokens, 'status'>) };
}

/**
 * Trade a code for tokens.
 *
 * @param attempt - From {@link authorize}.
 * @param url - Where the browser came back to.
 * @param changes - Fields to change.
 * @returns The answer.
 */
export function exchange(attempt: Attempt, url: string, changes: Record<string, string | null> = {}): Promise<Tokens> {
  return askForTokens(attempt.app, {
    grant_type: 'authorization_code',
    code: new URL(url).searchParams.get('code') ?? '',
    redirect_uri: attempt.redirectUri,
    code_verifier: attempt.verifier,
    ...changes,
  });
}

/**
 * Trade a refresh token for new tokens.
 *
 * @param client - The app.
 * @param token - Its refresh token.
 * @returns The answer.
 */
export function refresh(client: AppDocument, token: string): Promise<Tokens> {
  return askForTokens(client, { grant_type: 'refresh_token', refresh_token: token });
}

/**
 * The whole way from nothing to tokens.
 *
 * @param who - The merchant.
 * @param client - The app.
 * @param answer - What to change on the consent page. Its `scopes` are also what the app asks for.
 * @returns The tokens.
 * @throws When any step is refused.
 */
export async function connect(who: Person, client: AppDocument, answer: Answer = {}): Promise<Tokens> {
  const scope = ['offline_access', ...(answer.scopes ?? READ)].join(' ');
  const attempt = await authorize(who, client, { scope });
  const { url, error } = await consent(who, attempt.location, answer);
  if (!url) throw new Error(`Consent was refused: ${error}`);
  const tokens = await exchange(attempt, url);
  if (tokens.status !== 200) throw new Error(`No tokens: ${tokens.error}`);
  return tokens;
}

/**
 * Read a token's claims, as `requireMcpAuth` hands them over once it has checked it.
 *
 * @param token - An access token.
 * @returns Its claims.
 */
export function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as Record<string, unknown>;
}

/**
 * What was recorded about somebody's apps.
 *
 * @param userId - Who.
 * @returns Event names, oldest first.
 */
export async function appEvents(userId: string): Promise<string[]> {
  const { rows } = await db.query<{ event: string }>(
    `SELECT event FROM auth_events WHERE user_id = $1 AND event LIKE 'app\\_%' ORDER BY id`,
    [userId]
  );
  return rows.map((row) => row.event);
}

/** Remove every person and app made here. */
export async function cleanUp(): Promise<void> {
  await db.query('DELETE FROM auth_events WHERE user_id = ANY($1::uuid[])', [userIds]);
  await db.query(`DELETE FROM rate_limits WHERE split_part(key, ':', 2) = ANY($1)`, [userIds]);
  await db.query('DELETE FROM stores WHERE owner_id = ANY($1::uuid[])', [userIds]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  await db.query('DELETE FROM "oauthClient" WHERE "clientId" = ANY($1)', [clientIds]);
}
