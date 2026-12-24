/**
 * Product options and variants: the rules, with no database and no React.
 *
 * The storefront selector, the admin editor and the persistence layer all import from here, which is
 * the only way three places agree on what a combination is called and which ones can be bought.
 *
 * **An option is a closed list of choices, and a variant is one combination of them.** A variant has
 * its own SKU, price and stock, so it can be counted and picked. Text a shopper types, such as an
 * engraving, is not a variant and must not be modelled as one: it has no SKU and no stock.
 *
 * Money is integer cents.
 */

/** Option axes on one product. Shopify's limit, and the `position` check on `product_options`. */
export const MAX_OPTIONS = 3;

/** Variants on one product. Shopify's limit, also enforced by a trigger in migration 047. */
export const MAX_VARIANTS = 2048;

/** One choice on an option. */
export interface OptionValue {
  /** Absent until saved. Renaming keeps it, which is what keeps a variant the same variant. */
  id?: string;
  value: string;
  /** Hex colour. When any value has one, the option is shown as swatches. */
  swatch: string | null;
}

/** One option, such as Size, with its choices in the order they are shown. */
export interface ProductOption {
  id?: string;
  name: string;
  values: OptionValue[];
}

/** What a shopper's browser needs to know about a variant. */
export interface StorefrontVariant {
  id: string;
  sku: string;
  /** Chosen value per option, in option order. */
  options: string[];
  priceCents: number;
  /** The price before the sale, or null when it is not on sale. */
  compareAtCents: number | null;
  /** Whether it can be bought right now. */
  available: boolean;
  /** Units left, or null when it is not limited by stock. */
  stock: number | null;
  /** Sold past zero: it can be bought, but none are on the shelf. */
  backorder: boolean;
  imageUrl: string | null;
}

/** How one choice should be offered, given the rest of the selection. */
export interface ValueState {
  value: string;
  swatch: string | null;
  /** `missing` means no such combination was ever made; `sold-out` means it was and has run out. */
  state: 'available' | 'sold-out' | 'missing';
}

/**
 * Name a combination.
 *
 * @param values - The chosen values, in option order.
 * @returns For example `Black / XL`.
 */
export function variantTitle(values: readonly string[]): string {
  return values.join(' / ');
}

/**
 * Identify a combination for comparison.
 *
 * JSON rather than a joined string: values are free text, and any separator a merchant could type
 * would make `["Red/Blue"]` and `["Red", "Blue"]` the same thing. Case is ignored because "green" and
 * "Green" are one colour to a shopper.
 *
 * @param values - The chosen values, in option order.
 * @returns A key two equal combinations share.
 */
export function combinationKey(values: readonly string[]): string {
  return JSON.stringify(values.map((value) => value.trim().toLowerCase()));
}

/**
 * How many combinations a set of options makes.
 *
 * @param options - The options.
 * @returns The product of their value counts, or 0 with no options.
 */
export function countCombinations(options: readonly Pick<ProductOption, 'values'>[]): number {
  return options.length === 0
    ? 0
    : options.reduce((total, option) => total * option.values.length, 1);
}

/**
 * Every combination of a set of options, first option slowest, as a merchant would list them.
 *
 * @param options - The options.
 * @returns The combinations.
 * @throws When there would be more than {@link MAX_VARIANTS}. Checked before any are built.
 */
export function allCombinations(options: readonly Pick<ProductOption, 'values'>[]): string[][] {
  const count = countCombinations(options);
  if (count > MAX_VARIANTS) {
    throw new Error(
      `These options make ${count.toLocaleString('en-US')} variants. ` +
        `The limit is ${MAX_VARIANTS.toLocaleString('en-US')}.`
    );
  }
  if (count === 0) return [];
  return options.reduce<string[][]>(
    (built, option) =>
      built.flatMap((prefix) => option.values.map((value) => [...prefix, value.value])),
    [[]]
  );
}

/**
 * Find the variant for a complete selection.
 *
 * @param variants - The product's variants.
 * @param selection - One value per option, null where nothing is chosen.
 * @returns The variant, or null when the selection is incomplete or was never made.
 */
export function findVariant<T extends { options: readonly string[] }>(
  variants: readonly T[],
  selection: readonly (string | null)[]
): T | null {
  if (selection.some((value) => value === null)) return null;
  const key = combinationKey(selection as string[]);
  return variants.find((variant) => combinationKey(variant.options) === key) ?? null;
}

/**
 * How to offer each choice on one option.
 *
 * Judged against the *other* options only. Judged against its own current value too, picking one size
 * would disable all the others, and the shopper could never change their mind.
 *
 * @param option - The option being shown.
 * @param optionIndex - Its place in the option order.
 * @param variants - The product's variants.
 * @param selection - The shopper's selection so far.
 * @returns One entry per choice, in display order.
 */
export function valueStates(
  option: ProductOption,
  optionIndex: number,
  variants: readonly StorefrontVariant[],
  selection: readonly (string | null)[]
): ValueState[] {
  return option.values.map(({ value, swatch }) => {
    const matching = variants.filter(
      (variant) =>
        variant.options[optionIndex] === value &&
        selection.every(
          (chosen, index) =>
            index === optionIndex || chosen === null || variant.options[index] === chosen
        )
    );
    return {
      value,
      swatch,
      state:
        matching.length === 0
          ? 'missing'
          : matching.some((variant) => variant.available)
            ? 'available'
            : 'sold-out',
    };
  });
}

/**
 * What choosing a value selects.
 *
 * When the rest of the selection does not come in this value, the shopper still gets the value they
 * pressed, and the options that no longer fit are cleared for them to choose again. Nothing is chosen
 * on their behalf.
 *
 * @param variants - The product's variants.
 * @param selection - The selection before.
 * @param optionIndex - Which option was pressed.
 * @param value - The value pressed.
 * @returns The selection after.
 */
export function chooseValue(
  variants: readonly Pick<StorefrontVariant, 'options'>[],
  selection: readonly (string | null)[],
  optionIndex: number,
  value: string
): (string | null)[] {
  const next: (string | null)[] = selection.map((_, index) => (index === optionIndex ? value : null));
  selection.forEach((chosen, index) => {
    if (index === optionIndex || chosen === null) return;
    const candidate = next.map((kept, at) => (at === index ? chosen : kept));
    const exists = variants.some((variant) =>
      candidate.every((wanted, at) => wanted === null || variant.options[at] === wanted)
    );
    if (exists) next[index] = chosen;
  });
  return next;
}

/**
 * The selection a product page opens on.
 *
 * A linked variant wins, sold out or not: the link was about that one. Otherwise only options with a
 * single value are filled in. A size is never chosen for someone, because an unnoticed default is an
 * order for the wrong size.
 *
 * @param options - The product's options.
 * @param variants - Its variants.
 * @param linkedVariantId - From `?variant=`.
 * @returns One entry per option.
 */
export function openingSelection(
  options: readonly ProductOption[],
  variants: readonly StorefrontVariant[],
  linkedVariantId: string | null
): (string | null)[] {
  const linked = variants.find((variant) => variant.id === linkedVariantId);
  if (linked) return [...linked.options];
  return options.map((option) => (option.values.length === 1 ? option.values[0].value : null));
}

/**
 * Whether two SKUs are the same one. Letter case never tells two SKUs apart, here or in the database.
 *
 * @param a - A SKU.
 * @param b - Another.
 * @returns True when they match.
 */
export function sameSku(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
