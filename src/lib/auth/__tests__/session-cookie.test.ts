/**
 * @jest-environment node
 */

/**
 * Logout has to actually delete the session cookie.
 *
 * The bug these cover: `NextResponse.cookies` is a map keyed by cookie *name*, so clearing
 * `session` on two paths through it kept only the last write. The `/` deletion - the one that
 * matters, since that is where `/api/onboarding/account` sets it - was silently dropped, and a
 * signed-out visitor kept a live session for the cookie's full seven days.
 */

import { NextResponse } from 'next/server';
import { clearSessionCookie, readSessionToken, sessionCookieName, setSessionCookie } from '../session-cookie';

beforeAll(() => {
  process.env.JWT_SECRET = 'unit-test-only-value-long-enough-to-pass';
});

/**
 * Collect every `Set-Cookie` header on a response.
 *
 * @param response - The response to read.
 * @returns One string per header.
 */
function setCookieHeaders(response: NextResponse): string[] {
  return response.headers.getSetCookie();
}

describe('clearSessionCookie', () => {
  it('emits a separate Set-Cookie per path rather than overwriting itself', () => {
    const headers = setCookieHeaders(clearSessionCookie(NextResponse.json({})));

    // The current cookie, then the old JWT cookie on both paths it was ever written to.
    expect(headers).toHaveLength(3);
    expect(headers[0]).toMatch(new RegExp(`^${sessionCookieName()}=;.*Path=/;`));
    expect(headers[1]).toMatch(/^session=;.*Path=\/;/);
    expect(headers[2]).toMatch(/^session=;.*Path=\/api\/auth/);
  });

  it('expires the cookie rather than setting a value', () => {
    for (const header of setCookieHeaders(clearSessionCookie(NextResponse.json({})))) {
      expect(header).toMatch(/^[\w.-]+=;/);
      expect(header).toContain('Max-Age=0');
      expect(header).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
      expect(header).toContain('HttpOnly');
    }
  });

  it('keeps the response body intact', async () => {
    const response = clearSessionCookie(NextResponse.json({ success: true }));
    await expect(response.json()).resolves.toEqual({ success: true });
  });
});

describe('the session cookie', () => {
  /** The `Cookie` header a browser would send back. */
  const sentBack = (token: string): string =>
    setCookieHeaders(setSessionCookie(NextResponse.json({}), token))[0].split(';')[0];

  it('survives a round trip', () => {
    expect(readSessionToken(new Headers({ cookie: `a=b; ${sentBack('token-1')}; c=d` }))).toBe('token-1');
  });

  it('is refused when the token or signature was changed', () => {
    const cookie = sentBack('token-1');
    expect(readSessionToken(new Headers({ cookie: cookie.replace('token-1', 'token-2') }))).toBeNull();
    expect(readSessionToken(new Headers({ cookie: `${sessionCookieName()}=token-1` }))).toBeNull();
    expect(readSessionToken(new Headers({ cookie: `${sessionCookieName()}=%E0%A4%A` }))).toBeNull();
  });

  it('is out of reach of scripts and cross-site posts', () => {
    const [header] = setCookieHeaders(setSessionCookie(NextResponse.json({}), 't'));
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=lax/i);
  });
});
