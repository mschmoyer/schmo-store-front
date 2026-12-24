/**
 * What reading a product page produces. Shared by the server that reads it and the review screen, so
 * nothing here may import server code.
 *
 * Every string is text from somebody else's website, already reduced to plain text with no markup.
 * Money is integer cents.
 */

/** Most variants brought over. More than this is a catalogue, not something anyone can review. */
export const MAX_PAGE_VARIANTS = 250;

/** Most images on one product, matching the gallery on the product page. */
export const MAX_DRAFT_IMAGES = 10;

/** Where on the page a value came from, most reliable first. */
export type FactSource = 'data' | 'tags' | 'text';

/** The fields a page can fill. */
export type PageField = 'name' | 'description' | 'vendor' | 'sku' | 'barcode' | 'productType' | 'weight';

/** A price range printed on the page. Whether it is the merchant's price or their cost is theirs to say. */
export interface PagePrice {
  minCents: number;
  maxCents: number;
  /** ISO 4217, or null when the page does not name one. */
  currency: string | null;
}

/** An image the page links to. Not fetched yet. */
export interface PageImage {
  url: string;
  /** True for images the page names as the product's own; false for others found on it. */
  main: boolean;
}

/** An option such as Size, with its values in page order. */
export interface PageOption {
  name: string;
  values: string[];
}

/** One combination the page sells. */
export interface PageVariant {
  /** One value per option, in option order. */
  options: string[];
  sku: string | null;
  barcode: string | null;
  priceCents: number | null;
  /** One of {@link ProductPage.images}, or null. */
  imageUrl: string | null;
}

/** A product page, as read. */
export interface ProductPage {
  /** The address it was finally found at. */
  url: string;
  name: string;
  description: string;
  vendor: string;
  sku: string;
  barcode: string;
  productType: string;
  weight: { value: number; unit: 'lb' | 'oz' | 'kg' | 'g' } | null;
  price: PagePrice | null;
  images: PageImage[];
  options: PageOption[];
  variants: PageVariant[];
  /** Where each filled field came from. */
  sources: Partial<Record<PageField, FactSource>>;
  /** Things the merchant should know before relying on this. */
  warnings: string[];
}

/** The preview response: the page, plus what this store already knows. */
export interface PagePreview {
  page: ProductPage;
  storeCurrency: string;
  /** A product in this store with the same SKU or barcode. */
  existing: { id: string; name: string } | null;
}
