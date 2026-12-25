import { USER_AGENT } from '@/lib/net/public-fetch';

import { cardVersion, type CardContent } from './content';
import { renderCard } from './render';

/**
 * Answer a request for a card.
 *
 * The version in the address is what makes a long cache safe: new content has a new address. Any other
 * address is sent to the current one instead of being drawn, so nobody can make the server draw the same
 * card a thousand times by adding things to the query string.
 *
 * @param request - The incoming request.
 * @param content - What to draw, or null when there is nothing to show publicly.
 * @returns The card, a redirect to its current address, or 404.
 */
export async function serveCard(request: Request, content: CardContent | null): Promise<Response> {
  // Our own image fetcher asking means a card is using a card as its picture, which would never end.
  if (!content || request.headers.get('user-agent') === USER_AGENT) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
  }

  const url = new URL(request.url);
  const current = `?v=${cardVersion(content)}`;
  if (url.search !== current) {
    return new Response(null, {
      status: 307,
      // Relative, so that a preview deployment or a proxy does not send the visitor to another host.
      headers: { Location: `${url.pathname}${current}`, 'Cache-Control': 'public, max-age=60' },
    });
  }

  const { bytes, contentType, complete } = await renderCard(content);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': complete
        ? 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400'
        : 'public, max-age=60, s-maxage=300',
    },
  });
}
