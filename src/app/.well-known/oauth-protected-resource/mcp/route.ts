/** `/.well-known/oauth-protected-resource/mcp`: where to sign in for `/mcp` (RFC 9728). */

import { discovery } from '@/lib/auth/oauth/discovery';
import { oauthRoute } from '@/lib/auth/oauth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Serve the document.
 *
 * @param request - The request.
 * @returns The resource's address, its permissions and its authorization server.
 */
export const GET = oauthRoute((request) =>
  discovery(request, ['resource', 'authorization_servers', 'scopes_supported', 'bearer_methods_supported'])
);
