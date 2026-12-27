/**
 * The session cookie: its name, how to read and sign it, and how to expire it.
 *
 * The format is Better Auth's (`<token>.<base64 HMAC-SHA256>`, URL-encoded). Reading it here rather
 * than through the library keeps every API route's cold start free of it, and lets `session.ts`
 * resolve a caller in one query. `__tests__/google-sign-in.test.ts` proves the two agree.
 */

import { createHmac, timingSafeEqual } from 'crypto';
import type { NextResponse } from 'next/server';
import { getAuthSecret, usesSecureCookies } from './env';

/** Shared with the Better Auth config, which names its cookies `<prefix>.<name>`. */
export const COOKIE_PREFIX = 'rebelshops';

/** Seven days, absolute. Sessions are not extended by use. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Ninety days, absolute, for the phone app. Longer than the web's because the phone's own lock guards
 * it, and an app that signed itself out weekly would stop delivering order alerts without a word.
 */
export const MOBILE_SESSION_TTL_SECONDS = 90 * 24 * 60 * 60;

/** The pre-Google JWT cookie and every path it was ever set on. Never read; only cleared. */
const LEGACY_COOKIE = { name: 'session', paths: ['/', '/api/auth'] } as const;

/**
 * The session cookie's name in this environment.
 *
 * @returns `__Secure-`-prefixed over HTTPS, so a plain-HTTP response cannot overwrite it.
 */
export function sessionCookieName(): string {
  return `${usesSecureCookies() ? '__Secure-' : ''}${COOKIE_PREFIX}.session_token`;
}

/**
 * Sign a session token.
 *
 * @param token - The raw token stored in `auth_sessions.token`.
 * @returns Base64 HMAC-SHA256.
 */
function signToken(token: string): string {
  return createHmac('sha256', getAuthSecret()).update(token).digest('base64');
}

/**
 * Read one cookie out of a `Cookie` header.
 *
 * @param cookieHeader - The raw header.
 * @param name - Cookie to find.
 * @returns The decoded value, or `null`.
 */
function readCookie(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    try {
      return decodeURIComponent(trimmed.slice(name.length + 1));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Split `<token>.<signature>` and check the signature.
 *
 * @param value - The presented credential.
 * @param prefix - What was signed in front of the token.
 * @returns The raw token, or `null`.
 */
function verifySigned(value: string | null, prefix = ''): string | null {
  const dot = value?.lastIndexOf('.') ?? -1;
  if (!value || dot <= 0) return null;

  const token = value.slice(0, dot);
  const presented = Buffer.from(value.slice(dot + 1));
  const expected = Buffer.from(signToken(prefix + token));
  return presented.length === expected.length && timingSafeEqual(presented, expected) ? token : null;
}

/** Signed in front of an app token, so a cookie's value is not also a bearer token, nor the reverse. */
const BEARER_PREFIX = 'mobile:';

/**
 * Whether a request identifies itself with an `Authorization: Bearer` header.
 *
 * Its cookies are then ignored, even when the token is bad. Otherwise a worthless header would be
 * enough to skip the cross-site check that protects them.
 *
 * @param headers - Request headers.
 * @returns `true` when a bearer header is present, valid or not.
 */
export function usesBearerToken(headers: Headers): boolean {
  return /^bearer /i.test(headers.get('authorization') ?? '');
}

/**
 * Build the credential the phone app sends.
 *
 * @param token - The raw token stored in `auth_sessions.token`.
 * @returns The value for `Authorization: Bearer`.
 */
export function signBearerToken(token: string): string {
  return `${token}.${signToken(BEARER_PREFIX + token)}`;
}

/**
 * Extract the session token from request headers, checking its signature.
 *
 * @param headers - Request headers.
 * @returns The raw token, or `null` when absent or tampered with. Says nothing about whether the
 *   session still exists; only the database knows that.
 */
export function readSessionToken(headers: Headers): string | null {
  if (usesBearerToken(headers)) {
    return verifySigned(headers.get('authorization')!.slice('bearer '.length).trim(), BEARER_PREFIX);
  }
  const cookieHeader = headers.get('cookie');
  return verifySigned(cookieHeader ? readCookie(cookieHeader, sessionCookieName()) : null);
}

/**
 * Attach a signed session cookie to a response.
 *
 * @param response - The response to modify.
 * @param token - The raw session token.
 * @returns The same response.
 */
export function setSessionCookie(response: NextResponse, token: string): NextResponse {
  response.cookies.set(sessionCookieName(), `${token}.${signToken(token)}`, {
    httpOnly: true,
    secure: usesSecureCookies(),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
  return response;
}

/**
 * Expire the session cookie, and the JWT cookie it replaced.
 *
 * Appended by hand because `response.cookies` is keyed by name: clearing `session` on two paths
 * through it silently keeps only the last.
 *
 * @param response - The response to modify.
 * @returns The same response.
 */
export function clearSessionCookie(response: NextResponse): NextResponse {
  const secure = usesSecureCookies() ? '; Secure' : '';
  const expire = (name: string, path: string): void =>
    response.headers.append(
      'Set-Cookie',
      `${name}=; Path=${path}; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Lax${secure}`
    );

  expire(sessionCookieName(), '/');
  for (const path of LEGACY_COOKIE.paths) expire(LEGACY_COOKIE.name, path);
  return response;
}
