/**
 * Cross-site request protection for cookie-authenticated calls.
 *
 * Sessions travel only in a cookie, which a browser attaches no matter which site caused the
 * request. `SameSite=Lax` stops most of that but still trusts every sibling subdomain; this does not.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Whether a request may act with its cookies' authority.
 *
 * @param request - The incoming request.
 * @returns `true` for safe methods, and for writes the browser says came from this exact origin. A
 *   write naming no origin is refused: every browser sends one, so its absence is not a merchant.
 */
export function isSameOriginRequest(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite) return fetchSite === 'same-origin';

  const origin = request.headers.get('origin');
  if (!origin) return false;
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Restrict a caller-supplied return path to this site.
 *
 * @param value - Candidate, typically `?next=`.
 * @param fallback - Used when the candidate is unsafe or absent.
 * @returns A same-origin path. Protocol-relative (`//evil`), backslash and absolute forms fall back.
 */
export function safeReturnPath(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return fallback;
  try {
    const base = 'https://internal.invalid';
    const url = new URL(value, base);
    const path = `${url.pathname}${url.search}`;
    // Asked again of the result: `/.//evil` is on this site until its dots are gone, and then it is `//evil`.
    return url.origin === base && new URL(path, base).origin === base ? path : fallback;
  } catch {
    return fallback;
  }
}
