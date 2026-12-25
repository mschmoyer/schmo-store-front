/**
 * `POST /api/auth/oauth2/token`: an app trades a code, or a refresh token, for an access token.
 *
 * Called by apps' servers, so there is no cookie and no origin check: the code or token is the authority.
 * Never limited by IP either. Everyone on Claude's website shares a handful of addresses.
 */

import { findRefreshToken } from '@/lib/auth/oauth/tokens';
import { endIfReplayed, forward, oauthError, oauthRoute, readForm } from '@/lib/auth/oauth/route';
import { endConnections } from '@/lib/mcp/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Issue tokens.
 *
 * @param request - A form with `grant_type` and what goes with it.
 * @returns The tokens, or an OAuth error.
 */
export const POST = oauthRoute(async (request) => {
  const read = await readForm(request);
  if (read instanceof Response) return read;

  const presented =
    read.form.get('grant_type') === 'refresh_token' ? await findRefreshToken(read.form.get('refresh_token') ?? '') : null;
  if (presented && !presented.connected) {
    // The library knows nothing of our end date, and would go on issuing tokens that every call refuses.
    await endConnections(presented.userId, { clientId: presented.clientId });
    return oauthError(400, 'invalid_grant', 'This connection has ended. Connect again');
  }

  const answer = await forward(request, read.body);
  if (presented && !answer.ok) await endIfReplayed(request, presented);
  return answer;
});
