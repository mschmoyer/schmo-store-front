/**
 * The state behind the review screen: what was read, what the merchant changed, and what gets sent.
 *
 * Plain functions, so the rules that matter (which price goes where, which images and variants are
 * left out) can be tested without rendering anything.
 */

import type { PageDraft } from '@/lib/catalog/page-import/draft-schema';
import {
  MAX_DRAFT_IMAGES,
  type PagePreview,
  type PagePrice,
  type PageVariant,
} from '@/lib/catalog/page-import/types';
import { centsToNumber, formatMoney, toCents } from '@/lib/billing/money';

/** What the page's price is to this merchant. A supplier's price and a shopper's look the same. */
export type PriceUse = 'price' | 'cost' | 'none';

/** One of the page's variants, with what the merchant changed. */
export interface ReviewVariant extends PageVariant {
  /** Stable across edits, for React. */
  key: string;
  included: boolean;
  /** Always a string while it is being typed. */
  sku: string;
}

/** Everything on the review screen that can change. */
export interface Review {
  name: string;
  description: string;
  vendor: string;
  productType: string;
  sku: string;
  barcode: string;
  categoryId: string | null;
  weight: number | string;
  weightUnit: PageDraft['weightUnit'];
  priceUse: PriceUse;
  price: number | string;
  cost: number | string;
  /** Addresses on the page, in the order they were picked. The first is the main image. */
  imageUrls: string[];
  /** Whether to bring the options over at all. */
  useOptions: boolean;
  optionNames: string[];
  variants: ReviewVariant[];
}

/**
 * Start a review from what a page said.
 *
 * Only the page's own product photos start ticked. The rest may be logos or other products.
 *
 * @param preview - The page and what the store already knows.
 * @returns The review.
 */
export function startReview({ page }: PagePreview): Review {
  return {
    name: page.name,
    description: page.description,
    vendor: page.vendor,
    productType: page.productType,
    sku: page.sku,
    barcode: page.barcode,
    categoryId: null,
    weight: page.weight?.value ?? '',
    weightUnit: page.weight?.unit ?? 'lb',
    priceUse: 'none',
    price: '',
    cost: '',
    imageUrls: page.images
      .filter((image) => image.main)
      .slice(0, MAX_DRAFT_IMAGES)
      .map((image) => image.url),
    useOptions: page.options.length > 0,
    optionNames: page.options.map((option) => option.name),
    variants: page.variants.map((variant, at) => ({
      ...variant,
      key: String(at),
      included: true,
      sku: variant.sku ?? '',
    })),
  };
}

/**
 * Whether the page's price can be used as it stands.
 *
 * @param price - The price on the page.
 * @param storeCurrency - What the store sells in.
 * @returns False when it is in another currency. There is no exchange rate here to convert it with.
 */
export function priceIsUsable(price: PagePrice | null, storeCurrency: string): boolean {
  return price !== null && (price.currency === null || price.currency === storeCurrency.toUpperCase());
}

/**
 * Write a page's price the way a shopper would see it.
 *
 * @param price - The price on the page.
 * @returns For example `$24.00` or `$24.00 to $30.00`. No symbol when the page names no currency.
 */
export function describePrice(price: PagePrice): string {
  const show = (cents: number): string =>
    price.currency ? formatMoney(cents, price.currency) : centsToNumber(cents).toFixed(2);
  return price.minCents === price.maxCents
    ? show(price.minCents)
    : `${show(price.minCents)} to ${show(price.maxCents)}`;
}

/**
 * Whether the page's variants are priced differently, so that one price box cannot hold them.
 *
 * @param review - The review.
 * @returns True when each variant should keep its own.
 */
export function pricedPerVariant(review: Review): boolean {
  if (!review.useOptions) return false;
  return new Set(review.variants.map((variant) => variant.priceCents)).size > 1;
}

/**
 * Answer "what is this price to you?".
 *
 * @param review - The review.
 * @param use - The answer.
 * @param page - The price on the page.
 * @returns The review with the price moved to the box it belongs in. What was typed in the other stays.
 */
export function applyPagePrice(review: Review, use: PriceUse, page: PagePrice): Review {
  const amount = pricedPerVariant(review) ? '' : centsToNumber(page.minCents);
  const next = { ...review, priceUse: use };
  // Take the page's price back out of the box it was in before.
  if (review.priceUse !== 'none' && review.priceUse !== use && review[review.priceUse] === amount) {
    next[review.priceUse] = '';
  }
  if (use !== 'none') next[use] = amount;
  return next;
}

/**
 * Work out what one variant will cost and sell for.
 *
 * @param review - The review.
 * @param variant - The variant.
 * @returns Cents, or null where nothing was given.
 */
export function variantMoney(
  review: Review,
  variant: ReviewVariant
): { priceCents: number | null; costCents: number | null } {
  const typed = { price: centsOrNull(review.price), cost: centsOrNull(review.cost) };
  if (pricedPerVariant(review) && review.priceUse !== 'none') {
    typed[review.priceUse] = variant.priceCents ?? typed[review.priceUse];
  }
  return { priceCents: typed.price, costCents: typed.cost };
}

/**
 * Find what stops a review from being saved.
 *
 * @param review - The review.
 * @returns What to fix, or null.
 */
export function reviewProblem(review: Review): string | null {
  if (!review.name.trim()) return 'Give the product a name';
  if (!review.useOptions) return null;
  if (review.optionNames.some((name) => !name.trim())) return 'Give every option a name';
  if (!review.variants.some((variant) => variant.included)) {
    return 'Tick at least one variant, or turn the options off';
  }
  return null;
}

/**
 * Build what gets sent.
 *
 * @param review - The reviewed page.
 * @param options - The page's options, for their values.
 * @param imageIds - The stored copy of each picked image, by its address on the page.
 * @returns The draft.
 */
export function toDraft(
  review: Review,
  options: readonly { values: string[] }[],
  imageIds: ReadonlyMap<string, string>
): PageDraft {
  const variants = review.useOptions ? review.variants.filter((variant) => variant.included) : [];
  const idOf = (url: string | null): string | null => {
    // A variant's picture is only copied when it was picked for the product.
    return url && review.imageUrls.includes(url) ? (imageIds.get(url) ?? null) : null;
  };
  return {
    name: review.name.trim(),
    description: review.description.trim(),
    sku: variants.length > 0 ? '' : review.sku.trim(),
    barcode: variants.length > 0 ? '' : review.barcode.trim(),
    vendor: review.vendor.trim(),
    productType: review.productType.trim(),
    categoryId: review.categoryId,
    priceCents: variants.length > 0 ? variantMoney(review, variants[0]).priceCents : centsOrNull(review.price),
    costCents: variants.length > 0 ? variantMoney(review, variants[0]).costCents : centsOrNull(review.cost),
    weight: Number(review.weight) > 0 ? Number(review.weight) : null,
    weightUnit: review.weightUnit,
    // Two addresses can hold the same photo, which is stored once.
    imageIds: [...new Set(review.imageUrls.flatMap((url) => imageIds.get(url) ?? []))],
    options:
      variants.length === 0
        ? []
        : review.optionNames.map((name, at) => {
            // An option may not list a value that none of its variants has.
            const used = new Set(variants.map((variant) => variant.options[at]));
            return { name: name.trim(), values: options[at].values.filter((value) => used.has(value)) };
          }),
    variants: variants.map((variant) => ({
      options: variant.options,
      sku: variant.sku.trim(),
      barcode: variant.barcode ?? '',
      ...variantMoney(review, variant),
      imageId: idOf(variant.imageUrl),
    })),
  };
}

/**
 * Read an amount box.
 *
 * @param amount - What Mantine's number box holds: a number, or an empty string.
 * @returns Cents, or null when it is blank.
 */
function centsOrNull(amount: number | string): number | null {
  return amount === '' ? null : toCents(amount);
}
