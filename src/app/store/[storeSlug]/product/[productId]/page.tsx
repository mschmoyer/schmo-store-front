import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { IconRuler2, IconTruck, IconWeight } from '@tabler/icons-react';

import { ProductSchema } from '@/components/product/ProductSchema';
import { StorefrontClickTracker } from '@/components/store/StorefrontClickTracker';
import { StorefrontShell } from '@/components/store/StorefrontShell';
import { BuyBox } from '@/components/store/product/BuyBox';
import { ProductGallery } from '@/components/store/product/ProductGallery';
import { ProductGrid } from '@/components/store/product/ProductGrid';
import { VariantPurchasePanel } from '@/components/store/product/VariantPurchasePanel';
import { VariantSelectionProvider } from '@/components/store/product/VariantSelection';
import {
  Notice,
  Pill,
  SectionHeading,
  StockIndicator,
  StoreBand,
  StoreContainer,
  StorePrice,
  cx,
} from '@/components/store/ui';
import { cardLook } from '@/components/store/ui/cards';

import { loadStorefront, type SearchParams } from '../../../_lib/load';
import { getProduct, getRelatedProducts } from '../../../_lib/queries';
import { isMerchantSelfView } from '@/lib/analytics/storefront-clicks';
import { resolveRetiredSlug } from '@/lib/catalog/slug';
import { readStorefrontVariants } from '@/lib/catalog/variants.db';
import { storefrontUrl } from '@/lib/seo/siteUrl';
import { getPublicShare } from '@/lib/social-preview/load';
import { sharedProduct } from '@/lib/social-preview/content';
import { itemShareTags } from '@/lib/social-preview/metadata';
import { sanitizeRichText, toParagraphs } from '../../../_lib/html';
import {
  formatDimensions,
  formatWeight,
  isPurchasable,
  productHref,
  stockState,
} from '../../../_lib/present';
import styles from '@/components/store/product/ProductDetail.module.css';
import sectionStyles from '@/components/store/sections/Sections.module.css';

interface ProductPageProps {
  params: Promise<{ storeSlug: string; productId: string }>;
  searchParams: Promise<SearchParams>;
}

/**
 * Metadata built from the product's own copy.
 * @param props - Route params
 * @returns Product-specific metadata
 */
export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { storeSlug, productId } = await params;
  const share = await getPublicShare(storeSlug);
  if (!share) return { title: 'Shop unavailable' };

  const product = await getProduct(share.store.id, productId);
  if (!product) return { title: 'Product not found' };

  const description =
    product.metaDescription || product.shortDescription || product.longDescription || '';

  const canonical = storefrontUrl(storeSlug, `/product/${product.slug}`);

  return {
    title: product.metaTitle || product.name,
    description: description.slice(0, 300),
    /*
     * Its own URL, not the platform's marketing homepage.
     *
     * The root layout sets `alternates.canonical` to the site root and Next inherits `alternates`
     * down the tree, so without this every product page on every merchant's storefront declared
     * itself a duplicate of rebelshops.com.
     *
     * Built from `product.slug` rather than the incoming `productId`, so the id form of the URL and
     * a retired slug both point at the one canonical address.
     */
    alternates: { canonical },
    ...itemShareTags(share, sharedProduct(product), {
      path: `/store/${storeSlug}/product/${product.slug}`,
      description,
    }),
  };
}

/**
 * The product detail page.
 *
 * Built around what a shopper actually needs to decide: a gallery they can
 * operate with the keyboard, an honest price with a real compare-at, a concrete
 * stock state, a quantity control, and — because this platform is
 * shipping-centric — the recorded weight and boxed dimensions stated plainly
 * rather than hidden in a spec table nobody opens.
 *
 * Any merchant HTML in the description is sanitised before rendering; see
 * `_lib/html.ts`. Structured data is emitted from real fields only, with no
 * fabricated ratings or reviews.
 *
 * @param props - Route and search params
 * @returns The themed product page
 */
export default async function ProductPage({ params, searchParams }: ProductPageProps) {
  const [{ storeSlug, productId }, search] = await Promise.all([params, searchParams]);

  const result = await loadStorefront(storeSlug, search);
  if (!result.ok) return result.fallback;

  const { store, theme } = result.data;
  const product = await getProduct(store.id, productId);
  if (!product) {
    /*
     * Before giving up, check whether this URL used to belong to a product.
     *
     * `product_slug_history`, the unique index on it, the writes from the edit and import routes,
     * and `resolveRetiredSlug` itself all existed and nothing called any of it — so renaming a
     * product still 404'd every link, bookmark and search result pointing at the old URL, which is
     * the entire loss migration 025 built the table to prevent. A 301 is what tells a search engine
     * to move its ranking across rather than drop the page.
     */
    const currentSlug = await resolveRetiredSlug(store.id, productId);
    if (currentSlug) {
      permanentRedirect(`/store/${storeSlug}/product/${currentSlug}`);
    }
    notFound();
  }

  const [related, choices] = await Promise.all([
    getRelatedProducts(product, 4),
    product.hasOptions ? readStorefrontVariants(store.id, product.id) : null,
  ]);
  // Same decision the layout makes for `storefront_view`, so a merchant browsing their own
  // catalogue is suppressed from both events rather than half of one.
  const ownerViewing = await isMerchantSelfView(store.id);

  const state = stockState(product);
  const purchasable = isPurchasable(product);
  // Sizes weigh different amounts, and the product row carries only the first one's weight.
  const weight = choices ? null : formatWeight(product);
  const dimensions = formatDimensions(product);
  const base = `/store/${store.storeSlug}`;
  const path = productHref(store.storeSlug, product);

  const images = [
    product.featuredImageUrl,
    ...product.galleryImages,
    ...(choices?.variants.map((variant) => variant.imageUrl) ?? []),
  ]
    .filter((url): url is string => Boolean(url))
    // The featured image is often repeated in the gallery column.
    .filter((url, index, all) => all.indexOf(url) === index);

  const descriptionHtml = sanitizeRichText(product.descriptionHtml);
  const paragraphs = descriptionHtml ? [] : toParagraphs(product.longDescription);

  const maxQuantity =
    product.trackInventory && !product.allowBackorder
      ? Math.max(product.stockQuantity, 1)
      : 99;

  const layout = (
    <div className={styles.layout}>
      <ProductGallery images={images} name={product.name} sku={choices ? '' : product.sku} />
      <div className={styles.buy}>
        <div className={styles.titleBlock}>
          {product.categoryName ? (
            <span className={styles.category}>{product.categoryName}</span>
          ) : null}
          <h1>{product.name}</h1>
          {choices ? null : <span className={styles.sku}>SKU {product.sku}</span>}
        </div>

        {choices ? null : (
          <div className={styles.priceRow}>
            <StorePrice
              value={product.price}
              compareAt={product.compareAtPrice}
              currency={store.currency}
              size="lg"
            />
            <StockIndicator state={state} quantity={product.stockQuantity} />
          </div>
        )}

        {product.shortDescription ? (
          <p className={styles.summary}>{product.shortDescription}</p>
        ) : null}

        {choices ? (
          <VariantPurchasePanel
            productId={product.id}
            productName={product.name}
            currency={store.currency}
            cartHref={`${base}/cart`}
            lowStockThreshold={product.lowStockThreshold}
          />
        ) : (
          <BuyBox
            productId={product.id}
            productName={product.name}
            maxQuantity={maxQuantity}
            disabled={!purchasable}
            cartHref={`${base}/cart`}
          />
        )}

        {weight || dimensions || product.requiresShipping ? (
          <div className={styles.facts}>
            {weight ? (
              <div className={styles.fact}>
                <span className={styles.factLabel}>
                  <IconWeight size={15} aria-hidden="true" />
                  Shipping weight
                </span>
                <span className={styles.factValue}>{weight}</span>
              </div>
            ) : null}
            {dimensions ? (
              <div className={styles.fact}>
                <span className={styles.factLabel}>
                  <IconRuler2 size={15} aria-hidden="true" />
                  Boxed size
                </span>
                <span className={styles.factValue}>{dimensions}</span>
              </div>
            ) : null}
            <div className={styles.fact}>
              <span className={styles.factLabel}>
                <IconTruck size={15} aria-hidden="true" />
                Delivery
              </span>
              <span className={styles.factValue}>
                {product.requiresShipping ? 'Ships to you' : 'No shipping needed'}
              </span>
            </div>
          </div>
        ) : null}

        <Notice icon={<IconTruck size={16} />}>
          Shipping is calculated at checkout from your delivery address — we do not estimate
          it here, because a guess would be wrong as often as it was right.
        </Notice>

        {product.tags.length > 0 ? (
          <div className={styles.tags}>
            {product.tags.slice(0, 8).map((tag) => (
              <Pill key={tag}>{tag}</Pill>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <StorefrontShell {...result.data}>
      <ProductSchema product={product} store={store} path={path} />
      {/*
        `product_view` is recorded here rather than in the layout because only this page knows the
        product's id — the URL carries a slug, and the click table's `product_id` is a real foreign
        key. The layout's `storefront_view` still fires for this page too; the two events answer
        different questions ("how much traffic" vs "which products get looked at").
      */}
      <StorefrontClickTracker
        storeId={store.id}
        eventType="product_view"
        productId={product.id}
        enabled={!ownerViewing}
      />

      <StoreBand>
        <StoreContainer>
          <nav className={styles.crumbs} aria-label="Breadcrumb">
            <Link href={base} className={styles.crumbLink}>
              {store.storeName}
            </Link>
            <span className={styles.crumbSep} aria-hidden="true">
              /
            </span>
            <Link href={`${base}/products`} className={styles.crumbLink}>
              Products
            </Link>
            {product.categoryName && product.categorySlug ? (
              <>
                <span className={styles.crumbSep} aria-hidden="true">
                  /
                </span>
                <Link
                  href={`${base}/products?category=${encodeURIComponent(product.categorySlug)}`}
                  className={styles.crumbLink}
                >
                  {product.categoryName}
                </Link>
              </>
            ) : null}
            <span className={styles.crumbSep} aria-hidden="true">
              /
            </span>
            <span className={styles.crumbCurrent} aria-current="page">
              {product.name}
            </span>
          </nav>

          {choices ? (
            <VariantSelectionProvider
              options={choices.options}
              variants={choices.variants}
              linkedVariantId={typeof search.variant === 'string' ? search.variant : null}
            >
              {layout}
            </VariantSelectionProvider>
          ) : (
            layout
          )}

          {descriptionHtml || paragraphs.length > 0 ? (
            <div className={styles.description}>
              <SectionHeading heading="Details" level={2} />
              <div className={sectionStyles.prose}>
                {descriptionHtml ? (
                  <div dangerouslySetInnerHTML={{ __html: descriptionHtml }} />
                ) : (
                  paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)
                )}
              </div>
            </div>
          ) : null}
        </StoreContainer>
      </StoreBand>

      {related.length > 0 ? (
        <StoreBand tone="sunken">
          <StoreContainer>
            <SectionHeading heading="You might also like" level={2} />
            <ProductGrid
              products={related}
              storeSlug={store.storeSlug}
              currency={store.currency}
              card={theme.productCard}
              look={cardLook(theme)}
              columns={4}
              priorityCount={0}
              className={cx()}
            />
          </StoreContainer>
        </StoreBand>
      ) : null}
    </StorefrontShell>
  );
}
