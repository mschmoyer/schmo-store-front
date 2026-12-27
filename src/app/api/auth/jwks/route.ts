/** `GET /api/auth/jwks`: the public keys access tokens are signed with. */

import { forward, oauthRoute } from '@/lib/auth/oauth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Serve the keys.
 *
 * @param request - The request.
 * @returns A JSON Web Key Set. Public halves only.
 */
export const GET = oauthRoute((request) => forward(request));
