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
 * The section that fixes a listing problem.
 *
 * @param issue - A key the product route reports in `needs_attention`.
 * @param hasOptions - Price and stock are per variant on a product with options.
 * @returns The section to open.
 */
export function attentionTab(issue: string, hasOptions: boolean): ProductTab {
  switch (issue) {
    case 'no_price':
    case 'no_cost':
    case 'negative_margin':
      return hasOptions ? 'variants' : 'pricing';
    case 'out_of_stock':
      return hasOptions ? 'variants' : 'stock';
    case 'no_image':
      return 'images';
    case 'no_seo':
      return 'seo';
    default:
      return 'details';
  }
}

/** Marks where the open section starts, so that a jump can put it just under the sticky picker. */
export const SECTION_START_ID = 'product-section-start';

/**
 * Bring the start of the open section into view.
 *
 * @param tab - The section, already open.
 * @param when - `past` scrolls only if the page is below the section's start, as after the picker.
 * `away` also scrolls when the start is too low to show anything of the section, and puts focus on
 * the section.
 */
export function revealSection(tab: ProductTab, when: 'past' | 'away'): void {
  const start = document.getElementById(SECTION_START_ID);
  if (!start) return;
  const top = start.getBoundingClientRect().top;
  const limit = parseFloat(getComputedStyle(start).scrollMarginTop) || 0;
  if (top < limit || (when === 'away' && top > window.innerHeight / 2)) {
    start.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  }
  if (when === 'away') {
    document.querySelector<HTMLElement>(`[data-section="${tab}"]`)?.focus({ preventScroll: true });
  }
}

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
 * Put the cursor in a field and the field in the middle of the screen.
 *
 * Focus alone scrolls smoothly here, and any other scroll cancels that halfway, which left the field
 * behind the save bar.
 *
 * @param field - A key of {@link FIELD_TAB}, on the tab that is open.
 */
export function focusField(field: string): void {
  const element = document.getElementById(fieldId(field));
  element?.focus({ preventScroll: true });
  element?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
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
