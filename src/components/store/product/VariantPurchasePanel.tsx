'use client';

import { stockState } from '@/app/store/_lib/present';

import { StockIndicator, StorePrice, storeUi } from '../ui';
import { BuyBox } from './BuyBox';
import styles from './ProductDetail.module.css';
import { useVariantSelection } from './VariantSelection';
import { VariantSelector } from './VariantSelector';

export interface VariantPurchasePanelProps {
  productId: string;
  productName: string;
  currency: string;
  cartHref: string;
  lowStockThreshold: number;
}

/**
 * Price, stock, choices and add-to-cart for a product with options.
 *
 * Nothing is chosen on the shopper's behalf, and nothing can be added until they have. Until then the
 * price shown is the lowest, labelled "From" when they differ.
 *
 * @param props - {@link VariantPurchasePanelProps}
 * @returns The panel, or null outside a `VariantSelectionProvider`.
 */
export function VariantPurchasePanel({
  productId,
  productName,
  currency,
  cartHref,
  lowStockThreshold,
}: VariantPurchasePanelProps) {
  const state = useVariantSelection();
  if (!state) return null;
  const { options, variants, selection, selected } = state;

  const title = selected?.options.join(' / ') ?? null;
  const missing = options.filter((_, index) => selection[index] === null).map((o) => o.name);
  const nothingLeft = variants.every((variant) => !variant.available);
  const cheapest = variants.reduce<(typeof variants)[number] | null>(
    (low, variant) => (low && low.priceCents <= variant.priceCents ? low : variant),
    null,
  );
  const shown = selected ?? cheapest;

  let label = 'Add to cart';
  if (nothingLeft) label = 'Out of stock';
  else if (!selected) label = `Choose ${missing.join(' and ').toLowerCase()}`;
  else if (!selected.available) label = 'Out of stock';

  const stock = selected
    ? stockState({
        trackInventory: selected.stock !== null || selected.backorder,
        stockQuantity: selected.stock ?? 0,
        lowStockThreshold,
        allowBackorder: selected.backorder,
      })
    : 'out-of-stock';

  return (
    <>
      <div className={styles.priceRow}>
        {shown ? (
          <StorePrice
            value={shown.priceCents / 100}
            compareAt={shown.compareAtCents === null ? null : shown.compareAtCents / 100}
            from={!selected && variants.some((v) => v.priceCents !== shown.priceCents)}
            currency={currency}
            size="lg"
          />
        ) : null}
        {selected || nothingLeft ? (
          <StockIndicator state={stock} quantity={selected?.stock ?? 0} />
        ) : null}
        {selected ? <span className={styles.sku}>SKU {selected.sku}</span> : null}
      </div>

      <VariantSelector />

      <BuyBox
        productId={productId}
        variantId={selected?.id ?? null}
        productName={title ? `${productName}, ${title}` : productName}
        maxQuantity={selected?.stock ?? 99}
        disabled={!selected?.available}
        disabledLabel={label}
        cartHref={cartHref}
      />

      {/* The price and stock change somewhere other than where the shopper pressed. */}
      <span role="status" aria-live="polite" className={storeUi.srOnly}>
        {selected ? `${title}: ${selected.available ? 'available' : 'out of stock'}` : ''}
      </span>
    </>
  );
}
