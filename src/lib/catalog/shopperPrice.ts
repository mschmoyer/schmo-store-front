/**
 * The price a shopper pays, in one place.
 *
 * The cart charged the override while the admin worked out margin from the sale price, so a product
 * sold at a profit was flagged as selling below cost. The SQL and the TypeScript here are the same
 * rule: override, then sale, then base, where an amount counts only when it is above zero.
 */

import { centsToNumber, toCents } from '@/lib/billing/money';

type Money = string | number | null | undefined;

/** The columns a price is settled from. */
export interface PricedRow {
  override_price?: Money;
  sale_price?: Money;
  base_price?: Money;
}

/**
 * What a shopper is charged for one unit.
 *
 * @param row - A product, or a variant with its product's `override_price`.
 * @returns Unit price in cents.
 */
export function resolveUnitPriceCents(row: PricedRow): number {
  const override = toCents(row.override_price);
  if (override > 0) return override;

  const sale = toCents(row.sale_price);
  if (sale > 0) return sale;

  return toCents(row.base_price);
}

/**
 * {@link resolveUnitPriceCents} as SQL, in decimal units.
 *
 * @param product - Alias of the `products` row, which holds the override.
 * @param priced - Alias of the row holding the sale and base price, when that is a variant.
 * @returns An expression containing no user input.
 */
export function shopperPriceSql(product = 'p', priced = product): string {
  return `(CASE WHEN ${product}.override_price > 0 THEN ${product}.override_price
                WHEN ${priced}.sale_price > 0 THEN ${priced}.sale_price
                ELSE ${priced}.base_price END)`;
}

/** What the admin shows beside a product's stored prices. */
export interface ShopperPrice {
  effective_price: number;
  /** Null without a recorded cost: 100% on an unknown cost would be a fabricated figure. */
  margin_percent: number | null;
}

/**
 * The shopper's price and the margin on it.
 *
 * @param row - The stored prices and cost.
 * @returns Display figures, with the margin to one decimal place.
 */
export function shopperPrice(row: PricedRow & { cost_price?: Money }): ShopperPrice {
  const price = resolveUnitPriceCents(row);
  const cost = row.cost_price === null || row.cost_price === undefined ? null : toCents(row.cost_price);
  return {
    effective_price: centsToNumber(price),
    margin_percent: cost !== null && price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : null
  };
}
