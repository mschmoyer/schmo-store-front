import { getProduct } from '@/app/store/_lib/queries';
import { itemCardContent, sharedProduct } from '@/lib/social-preview/content';
import { getPublicShare } from '@/lib/social-preview/load';
import { serveCard } from '@/lib/social-preview/serve';

/**
 * The picture shown when a product's link is shared. See the store's own `social-image` for why it lives
 * here and not under `/api`.
 *
 * @param request - The incoming request.
 * @param context - The store's slug and the product's slug or id.
 * @returns The card, or 404 when either is missing or not published.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeSlug: string; productId: string }> },
): Promise<Response> {
  const { storeSlug, productId } = await params;
  const share = await getPublicShare(storeSlug);
  const product = share && (await getProduct(share.store.id, productId));
  return serveCard(request, product && itemCardContent(share, sharedProduct(product)));
}
