import { getBlogPost } from '@/app/store/_lib/queries';
import { itemCardContent, sharedPost } from '@/lib/social-preview/content';
import { getPublicShare } from '@/lib/social-preview/load';
import { serveCard } from '@/lib/social-preview/serve';

/**
 * The picture shown when a post's link is shared.
 *
 * @param request - The incoming request.
 * @param context - The store's slug and the post's.
 * @returns The card, or 404 when either is missing or not published.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeSlug: string; slug: string }> },
): Promise<Response> {
  const { storeSlug, slug } = await params;
  const share = await getPublicShare(storeSlug);
  const post = share && (await getBlogPost(share.store.id, slug));
  return serveCard(request, post && itemCardContent(share, sharedPost(post)));
}
