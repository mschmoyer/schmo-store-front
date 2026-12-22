/**
 * The wrapper every `/api/auth/**` route that needs a signed-in user shares.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest, type UserSession } from './session';

/**
 * Wrap a handler so it only runs for a signed-in user and never leaks an error.
 *
 * @param handler - Receives the request and the resolved session.
 * @returns A route handler: 401 when signed out or cross-site, 500 on an unexpected failure.
 */
export function withSession(
  handler: (request: NextRequest, session: UserSession) => Promise<NextResponse>
): (request: NextRequest) => Promise<NextResponse> {
  return async (request) => {
    try {
      const session = await getSessionFromRequest(request);
      const response = session
        ? await handler(request, session)
        : NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
      response.headers.set('Cache-Control', 'no-store');
      return response;
    } catch (error) {
      console.error(`[auth] ${request.method} ${request.nextUrl.pathname} failed:`, error);
      return NextResponse.json({ success: false, error: 'Something broke on our end.' }, { status: 500 });
    }
  };
}

/**
 * A 400 with one sentence.
 *
 * @param error - What to tell the user.
 * @returns The response.
 */
export function badRequest(error: string): NextResponse {
  return NextResponse.json({ success: false, error }, { status: 400 });
}

/**
 * Read a JSON object body, treating anything else as empty.
 *
 * @param request - The request.
 * @returns The body's fields, all still untrusted.
 */
export async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
