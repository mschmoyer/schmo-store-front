/** Which tab of the product editor each thing is on. */

/** The tabs, in order. */
export const TABS = [
  { value: 'details', label: 'Details' },
  { value: 'images', label: 'Images' },
  { value: 'pricing', label: 'Pricing' },
  { value: 'stock', label: 'Stock & shipping' },
  { value: 'variants', label: 'Variants' },
  { value: 'sourcing', label: 'Sourcing' },
  { value: 'seo', label: 'SEO' },
  { value: 'analytics', label: 'Analytics' }
] as const;

/** One of the product editor's tabs. */
export type ProductTab = (typeof TABS)[number]['value'];

/** The tab of every field a save can be refused for, in the order they are met. */
export const FIELD_TAB: Record<string, ProductTab> = {
  name: 'details',
  sku: 'details',
  slug: 'details',
  base_price: 'pricing',
  override_price: 'pricing',
  sale_price: 'pricing',
  sourcing_url: 'sourcing',
  meta_title: 'seo',
  meta_description: 'seo'
};

/**
 * The DOM id of a field, for putting the cursor in it.
 *
 * @param field - A key of {@link FIELD_TAB}.
 * @returns The id.
 */
export function fieldId(field: string): string {
  return `product-${field}`;
}

/**
 * Read a tab from an address.
 *
 * @param value - The `tab` parameter.
 * @returns The tab, or Details when it names none.
 */
export function parseProductTab(value: string | null): ProductTab {
  return TABS.find((tab) => tab.value === value)?.value ?? 'details';
}
