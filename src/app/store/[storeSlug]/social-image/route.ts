import { storeCardContent } from '@/lib/social-preview/content';
import { getPublicShare } from '@/lib/social-preview/load';
import { serveCard } from '@/lib/social-preview/serve';

/**
 * The picture shown when a store's link is shared.
 *
 * Under `/store` and not `/api`, because `robots.txt` closes `/api` and X will not fetch a picture from
 * an address it has been told to stay out of. An uploaded picture is served from here for that reason too.
 *
 * @param request - The incoming request.
 * @param context - The store's slug.
 * @returns The card, or 404 for a store that is missing or not published.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeSlug: string }> },
): Promise<Response> {
  const share = await getPublicShare((await params).storeSlug);
  return serveCard(request, share && storeCardContent(share));
}
