/**
 * `GET /api/auth/callback/google` — Google sends the browser back here.
 *
 * The only path forwarded to Better Auth, and only as GET. A wildcard `[...all]` would publish every
 * endpoint the library ships.
 */

import { getAuth } from '@/lib/auth/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Finish the OAuth exchange.
 *
 * @param request - Google's redirect, carrying `code` and `state`.
 * @returns A redirect: onward with a session cookie, or to `/login?error=…`.
 */
export async function GET(request: Request): Promise<Response> {
  return getAuth().handler(request);
}
