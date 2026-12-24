/**
 * How a variant reads to a person.
 *
 * Kept free of database imports so the admin's client components can use it.
 */

/** One choice that makes up a variant, such as Size: XL. */
export interface VariantChoice {
  name: string;
  value: string;
}

/**
 * Describe a variant by its choices.
 *
 * @param options - The variant's choices, empty for a product without options.
 * @returns `Size: XL, Color: Black`, or an empty string when there is nothing to choose.
 */
export function variantLabel(options: VariantChoice[] | null | undefined = []): string {
  return (options ?? []).map((choice) => `${choice.name}: ${choice.value}`).join(', ');
}

/**
 * A product's name with its variant's choices after it.
 *
 * @param name - The product name.
 * @param options - The variant's choices.
 * @returns The name alone for a product without options.
 */
export function variantName(name: string, options: VariantChoice[] | null | undefined = []): string {
  const label = variantLabel(options);
  return label ? `${name} (${label})` : name;
}
