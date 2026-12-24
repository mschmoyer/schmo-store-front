import type * as React from 'react';

import { formatMoney, stockState } from '@/app/store/_lib/present';
import type { ProductRecord } from '@/app/store/_lib/types';
import type { ResolvedTheme } from '@/lib/storefront-theme';

import { cx } from '../ui';
import type { CardLook } from '../ui/cards';
import { ProductCard } from './ProductCard';
import styles from './ProductCard.module.css';

export interface ProductGridProps {
  products: ProductRecord[];
  storeSlug: string;
  currency: string;
  card: ResolvedTheme['productCard'];
  /** Preferred desktop column count. The grid still reflows below its floor. */
  columns?: number;
  /** Tighter tiles, for dense presets and related-product rails. */
  compact?: boolean;
  /** Draw each tile as a bordered container. @default true */
  boxed?: boolean;
  /** How many leading images opt out of lazy loading. @default 4 */
  priorityCount?: number;
  className?: string;
  /** How the cards are dressed, from `cardLook`. */
  look?: CardLook;
}

/** Whether the availability line shows even in a shop that hides it. */
const isScarce = (product: ProductRecord): boolean =>
  !['in-stock', 'untracked'].includes(stockState(product));

/**
 * How tall a ticket's stub is: one height for the whole grid, so the tear lines meet across a row.
 *
 * A discounted price wraps on a narrow card. Whether it will is estimated from its letters, and the
 * `clamp` is an `if`: a second line when the longest price is wider than the card, nothing when not.
 *
 * @param products - Every product in the grid
 * @param currency - The store's currency
 * @param showStock - Whether the shop shows availability for everything
 * @returns A CSS length, resolved by the card
 */
function stubHeight(products: ProductRecord[], currency: string, showStock: boolean): string {
  const widest = Math.max(
    ...products.map(({ price, priceVaries, compareAtPrice }) => {
      const now = formatMoney(price, currency).length + (priceVaries ? 5 : 0);
      const was = compareAtPrice === null ? 0 : formatMoney(compareAtPrice, currency).length + 8;
      // Counted in small letters; the price itself is set about a third larger.
      return now * 1.3 + was;
    }),
  );
  const stock = showStock || products.some(isScarce);
  return [
    'calc(2 * var(--st-space-4) + 1.55 * var(--st-h5)',
    `+ clamp(0px, (${widest.toFixed(1)} * 0.6 * var(--st-small) + 2 * var(--st-space-2) - 100cqi) * 999, 1.55 * var(--st-h5))`,
    `${stock ? '+ var(--st-space-2) + 1.2 * var(--st-small)' : ''})`,
  ].join(' ');
}

/**
 * A responsive grid of product tiles.
 *
 * The column count is a *preference*, not a lock: the underlying track sizing
 * keeps a 260px floor, so the same grid that shows four across on a desktop
 * shows two on a tablet and one on a phone without a single media query, and
 * never produces the single narrow column this page used to render.
 *
 * @param props - {@link ProductGridProps}
 * @returns A grid of product cards, or null when there is nothing to show
 */
export function ProductGrid({
  products,
  storeSlug,
  currency,
  card,
  columns = 4,
  compact = false,
  boxed = true,
  priorityCount = 4,
  className,
  look,
}: ProductGridProps) {
  if (products.length === 0) return null;


  const cols = Math.min(Math.max(Math.round(columns) || 4, 2), 6);

  return (
    <div
      className={cx(styles.grid, compact && styles.gridCompact, className)}
      style={
        {
          '--_cols': cols,
          ...(look?.['data-card'] === 'ticket'
            ? { '--_foot-stub': stubHeight(products, currency, card.showStock !== false) }
            : {}),
        } as React.CSSProperties
      }
    >
      {products.map((product, index) => (
        <ProductCard
          key={product.id}
          product={product}
          storeSlug={storeSlug}
          currency={currency}
          card={card}
          boxed={boxed}
          look={look}
          priority={index < priorityCount}
        />
      ))}
    </div>
  );
}
