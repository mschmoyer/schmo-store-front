/**
 * `/.well-known/oauth-authorization-server/api/auth`: how an app signs somebody in (RFC 8414).
 *
 * The path ends in `/api/auth` because the issuer does.
 */

import { discovery } from '@/lib/auth/oauth/discovery';
import { oauthRoute } from '@/lib/auth/oauth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Serve the document.
 *
 * @param request - The request.
 * @returns The addresses and abilities of our sign-in.
 */
export const GET = oauthRoute((request) =>
  discovery(request, [
    'issuer',
    'authorization_endpoint',
    'token_endpoint',
    'revocation_endpoint',
    'jwks_uri',
    'scopes_supported',
    'response_types_supported',
    'response_modes_supported',
    'grant_types_supported',
    'code_challenge_methods_supported',
    'token_endpoint_auth_methods_supported',
    'token_endpoint_auth_signing_alg_values_supported',
    'revocation_endpoint_auth_methods_supported',
    'revocation_endpoint_auth_signing_alg_values_supported',
    'authorization_response_iss_parameter_supported',
    'client_id_metadata_document_supported',
  ])
);
