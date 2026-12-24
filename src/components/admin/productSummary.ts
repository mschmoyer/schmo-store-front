/** The few words the phone header and the section picker say about a product. */

import { ATTENTION_SHORT } from '@/lib/catalog/attention';
import { attentionTab, type ProductTab } from './productTabs';

/** What a section says beside its name. */
export interface SectionStatus {
  text: string;
  /** Something is missing there. */
  warn?: boolean;
}

/** The product figures these words are made of. */
export interface ProductFacts {
  stock_status: 'in_stock' | 'low_stock' | 'out_of_stock' | 'not_tracked';
  available: number;
  effective_price: number;
  price_max: number;
  has_options: boolean;
  variant_count: number;
  needs_attention: string[];
  featured_image_url?: string | null;
  gallery_images?: string[] | null;
  sales_data: { units_30d: number };
}

/**
 * The price as a shopper meets it: "From" when some variants cost more than the cheapest.
 *
 * @param product - {@link ProductFacts}
 * @returns For example "$64.00" or "From $64.00".
 */
export function priceLabel(product: ProductFacts): string {
  const price = `$${Number(product.effective_price || 0).toFixed(2)}`;
  return product.has_options && Number(product.price_max) > Number(product.effective_price)
    ? `From ${price}`
    : price;
}

/**
 * The stock position in words, short enough for one line of a phone.
 *
 * With options, low means that some variant is low, however many there are in all.
 *
 * @param product - {@link ProductFacts}
 * @returns For example "117 available" or "Only 4 available".
 */
export function stockWords(product: ProductFacts): string {
  switch (product.stock_status) {
    case 'not_tracked':
      return 'Stock not tracked';
    case 'out_of_stock':
      return 'Out of stock';
    case 'low_stock':
      return product.has_options ? 'Some variants low' : `Only ${Number(product.available)} available`;
    default:
      return `${Number(product.available)} available`;
  }
}

/**
 * What each section has to say in the phone's section picker: what is missing there, else a fact.
 *
 * @param product - {@link ProductFacts}
 * @param supplierName - The product's supplier, if any.
 * @returns A status for each section that has one.
 */
export function sectionStatuses(
  product: ProductFacts,
  supplierName: string | null
): Partial<Record<ProductTab, SectionStatus>> {
  const images = new Set([product.featured_image_url, ...(product.gallery_images ?? [])].filter(Boolean)).size;
  const statuses: Partial<Record<ProductTab, SectionStatus>> = {
    images: { text: `${images} image${images === 1 ? '' : 's'}` },
    pricing: { text: priceLabel(product) },
    stock: { text: stockWords(product) },
    variants: { text: product.has_options ? String(product.variant_count) : 'None' },
    analytics: { text: `${product.sales_data.units_30d} sold in 30 days` }
  };
  statuses.sourcing = { text: supplierName ?? 'No supplier' };
  /* Reversed, so that a section with two problems shows the one listed first. */
  for (const issue of [...product.needs_attention].reverse()) {
    statuses[attentionTab(issue, product.has_options)] = {
      text: ATTENTION_SHORT[issue] ?? issue.replace(/_/g, ' '),
      warn: true
    };
  }
  return statuses;
}
