import type { Metadata } from 'next';
import { storefrontUrl } from '@/lib/seo/siteUrl';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';

import { scheduleStoreRefresh } from '@/lib/services/afterResponse';

import { StorefrontClickTracker } from '@/components/store/StorefrontClickTracker';
import { isMerchantSelfView } from '@/lib/analytics/storefront-clicks';

import { shareDefaults } from '@/lib/social-preview/content';
import { getPublicShare } from '@/lib/social-preview/load';
import { storeShareTags } from '@/lib/social-preview/metadata';

import { getStoreBySlug } from '../_lib/queries';

/**
 * The store route group's layout.
 *
 * Deliberately thin. The themed shell — tokens, header, footer, cart provider —
 * is **not** here, because a Next.js layout never receives `searchParams` and
 * the preview protocol (spec section 10) needs `?preview=<token>` to decide
 * between the published theme and the draft. A layout-level shell would either
 * be unable to preview drafts at all, or would render published chrome around
 * a draft page.
 *
 * So the shell is a server component (`StorefrontShell`) that each page renders
 * with its own `searchParams`. This layout keeps the two things that genuinely
 * belong to the whole subtree: metadata, and the existence check.
 *
 * The existence check has to be *here* rather than in the page. `loading.tsx`
 * puts a Suspense boundary around the page, so by the time a page calls
 * `notFound()` the response has already begun streaming and the status line has
 * gone out as `200` — a soft 404, which tells search engines a dead shop URL is
 * a real page. The layout renders above that boundary, so throwing here
 * produces a genuine `404`.
 *
 * Only *existence* is checked here. Whether an existing shop may be shown
 * depends on the preview token, which a layout cannot read.
 *
 * It also mounts the buyer-click tracker, and this is the one place it can go: the layout is the
 * only node that wraps every storefront page (home, products, product detail, cart, checkout,
 * account) exactly once, so `storefront_view` is recorded once per page here instead of six times
 * in six pages that would each drift. The tracker is a client leaf that renders nothing — see
 * `components/store/StorefrontClickTracker.tsx` — so nothing above it stops being server-rendered.
 *
 * And it is where a visit refreshes the store, for the same reason: one node, once per page view.
 * The refresh (drain this store's queue, enqueue a ShipStation sync if stale, take today's inventory
 * snapshot) replaced the crons that kept the scale-to-zero database awake for shops nobody visits.
 * It runs in `after()` and is throttled in the database, so the visitor never waits on it. Demo
 * stores are not excluded: the loaded store record does not carry `is_demo`, and an extra query on
 * the render path to skip a throttled, at-most-six-times-an-hour side effect is the wrong trade.
 *
 * @param props.children - The page being rendered
 * @param props.params - The route's store slug
 * @returns The children, plus the tracking leaf
 */
export default async function StoreLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ storeSlug: string }>;
}) {
  // Opt in to request-time rendering explicitly. Every page below already reads `searchParams` and
  // the self-view check reads cookies, so this changes nothing today; it pins the guarantee the
  // refresh below depends on. `after()` does not make a route dynamic by itself — in a statically
  // rendered route its callback runs at build or revalidate time, not on a visit.
  await connection();

  const { storeSlug } = await params;
  const lookup = await getStoreBySlug(storeSlug, { allowUnpublished: true });
  if (!lookup.ok) notFound();

  // Refresh-on-visit: replaces the */5 and hourly crons that kept Neon awake for unvisited stores.
  // Entirely post-response (throttle check included), so the visitor waits for none of it.
  // Customizer preview iframes render this layout too; that is fine, the throttle absorbs reloads.
  scheduleStoreRefresh(lookup.store.id);

  const ownerViewing = await isMerchantSelfView(lookup.store.id);

  return (
    <>
      <StorefrontClickTracker
        storeId={lookup.store.id}
        enabled={!ownerViewing}
        trackCartAdds
      />
      {children}
    </>
  );
}

/**
 * Per-store metadata for every page under this store.
 *
 * A merchant's shop is titled with their name and described in their words. An
 * unpublished or missing shop is marked `noindex` so a private storefront never
 * turns up in search results.
 *
 * @param props.params - The route's store slug
 * @returns Metadata inherited by every page in the store
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ storeSlug: string }>;
}): Promise<Metadata> {
  const { storeSlug } = await params;
  const share = await getPublicShare(storeSlug);

  if (!share) {
    // Cleared, not left out: what is left out is inherited, and a private shop's link would unfurl as
    // an advertisement for the platform.
    return {
      title: 'Shop unavailable',
      description: null,
      openGraph: null,
      twitter: null,
      robots: { index: false, follow: false },
    };
  }

  const { store } = share;
  const title = store.metaTitle || store.storeName;
  const description = shareDefaults(share).shareDescription;

  const canonical = storefrontUrl(storeSlug);

  return {
    title: { default: title, template: `%s · ${store.storeName}` },
    description,
    /*
     * The canonical has to be set here, and on every page beneath, because the root layout spreads
     * `generateLandingPageMeta()` — which sets `alternates.canonical` to the platform's marketing
     * homepage — and Next inherits `alternates` down the route tree. Nothing overrode it, so every
     * merchant's every product and collection page told Google it was a duplicate of
     * rebelshops.com. That is the strongest de-indexing signal a page can send about itself, on a
     * platform whose merchants are found through organic search.
     */
    alternates: { canonical },
    ...storeShareTags(share),
  };
}
