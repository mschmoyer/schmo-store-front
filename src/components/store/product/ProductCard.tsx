import Image from '@/components/ui/Image';
import Link from 'next/link';

import { productHref, stockState } from '@/app/store/_lib/present';
import type { ProductRecord } from '@/app/store/_lib/types';
import type { ResolvedTheme } from '@/lib/storefront-theme';

import { Pill, StockIndicator, StoreLinkButton, StorePrice, cx } from '../ui';
import type { CardLook } from '../ui/cards';
import { AddToCartButton } from './AddToCartButton';
import { ProductMark } from './ProductMark';
import cards from '../ui/Cards.module.css';
import ui from '../ui/StoreUI.module.css';
import styles from './ProductCard.module.css';

const PLAIN_CARD: CardLook = { 'data-surface': 'card' };

export interface ProductCardProps {
  product: ProductRecord;
  storeSlug: string;
  currency: string;
  /** The resolved theme's `productCard` block. */
  card: ResolvedTheme['productCard'];
  /** Set on the first row so the LCP image is not lazy. */
  priority?: boolean;
  /** Draw the card as a bordered/elevated container. @default true */
  boxed?: boolean;
  /** How the card is dressed, from `cardLook`. */
  look?: CardLook;
}

/**
 * One product tile.
 *
 * Every visual decision here is the merchant's, read from `productCard`:
 * the image ratio (`--st-ratio-product`), how the photograph fits, whether the
 * text is left or centre aligned, whether a vendor line shows, whether hovering
 * lifts / zooms / swaps to a second image, and whether quick-add appears.
 *
 * Availability is a dot **and** a word, never colour alone, and the compare-at
 * price is only rendered when the query layer reports a genuine saving.
 *
 * The SKU line keeps its height when a product has none, so the photographs in a row stay level.
 *
 * The whole tile is clickable via a stretched pseudo-element on the product
 * name, which keeps exactly one link in the accessibility tree rather than
 * wrapping an interactive quick-add button inside an anchor.
 *
 * Quick add is in the markup twice and CSS shows one: over the photograph where a pointer can hover,
 * under the price on a touch screen. The photograph clips, so neither place can serve both.
 *
 * @param props - {@link ProductCardProps}
 * @returns A product tile
 */
export function ProductCard({
  product,
  storeSlug,
  currency,
  card,
  priority = false,
  boxed = true,
  look = PLAIN_CARD,
}: ProductCardProps) {
  const href = productHref(storeSlug, product);
  const state = stockState(product);
  const soldOut = state === 'out-of-stock';

  // `swap` needs a genuine second photograph; without one the effect is a
  // cross-fade to nothing, so it simply does not apply.
  const swapSrc =
    card.hoverEffect === 'swap'
      ? product.galleryImages.find((url) => url && url !== product.featuredImageUrl)
      : undefined;

  const discounted = product.compareAtPrice !== null;
  const tag = card.showTag ? product.tags[0] : undefined;
  // Something the shopper would want to know before clicking is always said.
  const showStock = card.showStock !== false || !(state === 'in-stock' || state === 'untracked');

  const quickAdd = !card.showQuickAdd || soldOut ? null : product.hasOptions ? (
    <StoreLinkButton href={href} size="sm" block aria-label={`Choose options for ${product.name}`}>
      Choose options
    </StoreLinkButton>
  ) : (
    <AddToCartButton
      productId={product.id}
      productName={product.name}
      size="sm"
      block
      label="Quick add"
      hideIcon
    />
  );

  return (
    <article
      {...(boxed ? look : {})}
      className={cx(
        styles.card,
        boxed && styles.cardBoxed,
        soldOut && styles.cardSoldOut,
        boxed && look.className,
        boxed && look['data-card'] === 'ticket' && cards.foot,
        // Left out of an untouched card: lining prices up along a row would move them.
        (card.showSku || card.showSummary || (boxed && look.className)) && styles.cardAligned,
      )}
    >
      {card.showSku ? <span className={styles.sku}>{product.sku}</span> : null}

      <div className={styles.media} data-frame={card.imageFrame}>
        <div className={styles.flags}>
          {discounted ? (
            <Pill brand look={card.badgeStyle}>
              Sale
            </Pill>
          ) : null}
          {soldOut ? <Pill look={card.badgeStyle}>Sold out</Pill> : null}
        </div>

        <div className={styles.mediaInner}>
          {product.featuredImageUrl ? (
            <Image
              src={product.featuredImageUrl}
              alt={product.name}
              fill
              sizes="(max-width: 640px) 90vw, (max-width: 1100px) 45vw, 300px"
              priority={priority}
              className={styles.image}
            />
          ) : (
            // No photograph: a mark generated from the merchant's own palette,
            // never a grey "no image" box.
            <ProductMark name={product.name} sku={product.hasOptions ? '' : product.sku} />
          )}

          {swapSrc ? (
            <Image
              src={swapSrc}
              alt=""
              aria-hidden="true"
              fill
              sizes="(max-width: 640px) 90vw, (max-width: 1100px) 45vw, 300px"
              className={styles.imageAlt}
            />
          ) : null}
        </div>

        {tag ? (
          <span className={styles.tag}>
            <Pill look={card.badgeStyle}>{tag}</Pill>
          </span>
        ) : null}

        {quickAdd ? <div className={styles.quickAdd}>{quickAdd}</div> : null}
      </div>

      <div className={styles.body}>
        {card.showVendor && product.categoryName ? (
          <span className={styles.vendor}>{product.categoryName}</span>
        ) : null}

        <h3 className={cx(styles.name, card.nameSize === 'large' && styles.nameLarge)}>
          <Link href={href} className={styles.nameLink}>
            {product.name}
          </Link>
        </h3>

        {card.showSummary && product.shortDescription ? (
          <p
            className={cx(
              styles.summary,
              card.summaryStyle === 'accent' ? ui.accentLine : styles.summaryPlain,
            )}
          >
            {product.shortDescription}
          </p>
        ) : null}

        <div className={styles.meta}>
          <StorePrice
            value={product.price}
            compareAt={product.compareAtPrice}
            from={product.priceVaries}
            currency={currency}
          />
          {showStock ? <StockIndicator state={state} quantity={product.stockQuantity} /> : null}
        </div>

        {quickAdd ? <div className={styles.quickAddTouch}>{quickAdd}</div> : null}
      </div>
    </article>
  );
}
