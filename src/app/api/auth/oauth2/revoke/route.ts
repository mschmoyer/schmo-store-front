/**
 * `POST /api/auth/oauth2/revoke`: an app hands back a token, for example when the merchant signs out of it.
 */

import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { appHost } from '@/lib/auth/oauth/apps';
import { endIfReplayed, forward, oauthRoute, readForm } from '@/lib/auth/oauth/route';
import { findRefreshToken, hasUsableRefreshToken } from '@/lib/auth/oauth/tokens';
import { endConnections } from '@/lib/mcp/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Revoke a token, and end the connection once nothing is left that could use it.
 *
 * @param request - A form with `token`.
 * @returns An empty 200, also for a token we do not know, as the standard asks.
 */
export const POST = oauthRoute(async (request) => {
  const read = await readForm(request);
  if (read instanceof Response) return read;

  const presented = await findRefreshToken(read.form.get('token') ?? '');
  const answer = await forward(request, read.body);
  if (!presented || !answer.ok || (await endIfReplayed(request, presented))) return answer;

  // Claude Code on another computer is the same app and may still be signed in.
  if (!(await hasUsableRefreshToken(presented.userId, presented.clientId))) {
    const [ended] = await endConnections(presented.userId, { clientId: presented.clientId });
    if (ended) {
      // `currentGrant` reads `by` and `connectionId`, to tell this from the merchant ending it.
      await recordAuthEvent(presented.userId, 'app_disconnected', sourceOf(request.headers), {
        host: appHost(ended.clientId),
        by: 'app',
        connectionId: ended.id,
      });
    }
  }
  return answer;
});
