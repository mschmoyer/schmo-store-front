/**
 * Reading a product out of schema.org data, whether it came from JSON-LD or microdata.
 *
 * Shops publish this for search engines, so it is the most reliable thing on the page. It is still
 * written by a stranger: any property can be missing, be the wrong type, or be a list where one value
 * was expected. Every read here copes with all three and gives up quietly.
 */

import { toCents } from '@/lib/billing/money';
import { combinationKey, MAX_OPTIONS } from '@/lib/catalog/variants';

import type { DataNode } from './read-html';
import { toLine } from './text';
import { MAX_PAGE_VARIANTS, type PageOption, type PagePrice, type PageVariant, type ProductPage } from './types';

/** Most objects looked at while searching one page. */
const MAX_NODES = 5_000;

const PRODUCT_TYPES = new Set(['product', 'productgroup', 'productmodel', 'individualproduct', 'someproducts']);

/** schema.org properties that tell variants apart, and what to call the option. */
const AXES: Record<string, string> = { color: 'Color', size: 'Size', material: 'Material', pattern: 'Pattern' };

/** What shop software fills in when nobody named a brand. */
const NO_BRAND = /^\s*(?:unspecified|unknown|unbranded|generic|none|n\/?a|default|-+)\s*$/i;

const WEIGHT_UNITS: Record<string, 'lb' | 'oz' | 'kg' | 'g'> = {
  lbr: 'lb', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  onz: 'oz', oz: 'oz', ounce: 'oz', ounces: 'oz',
  kgm: 'kg', kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  grm: 'g', g: 'g', gram: 'g', grams: 'g',
};

/** What structured data said. Text is raw; images are as written on the page. */
export interface ProductFacts {
  name: string;
  description: string;
  vendor: string;
  sku: string;
  barcode: string;
  productType: string;
  weight: ProductPage['weight'];
  price: PagePrice | null;
  images: string[];
  options: PageOption[];
  variants: PageVariant[];
  /** What to tell the merchant about versions that could not be read. */
  variantNote: string | null;
}

const isNode = (value: unknown): value is DataNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];

/**
 * The first piece of text in a value.
 *
 * @param value - Text, a number, an object with a name, or a list of those.
 * @returns The text, or an empty string.
 */
function textIn(value: unknown): string {
  for (const entry of listOf(value).slice(0, 20)) {
    const inner = isNode(entry) ? (entry['@value'] ?? entry.name ?? entry.value) : entry;
    if (typeof inner === 'string' && inner.trim()) return inner;
    if (typeof inner === 'number' && Number.isFinite(inner)) return String(inner);
  }
  return '';
}

/**
 * An object's types, without the schema.org prefix.
 *
 * @param node - The object.
 * @returns Lower-case type names.
 */
function typesOf(node: DataNode): string[] {
  return listOf(node['@type'])
    .filter((type): type is string => typeof type === 'string')
    .map((type) => type.replace(/^.*[/#:]/, '').toLowerCase());
}

/**
 * Parse the JSON-LD on a page.
 *
 * @param scripts - Script contents.
 * @returns The top-level values that could be read. A broken script is skipped.
 */
export function parseJsonLd(scripts: readonly string[]): unknown[] {
  return scripts.flatMap((script) => {
    const text = script
      .trim()
      .replace(/^(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/|<!\[CDATA\[)/, '')
      .replace(/(?:-->|\/\*\s*\]\]>\s*\*\/|\]\]>)$/, '')
      .replace(/;\s*$/, '');
    // Raw line breaks inside a string are the usual mistake, and harmless everywhere else.
    for (const attempt of [text, text.replace(/[\u0000-\u001F]+/g, ' ')]) {
      try {
        return [JSON.parse(attempt) as unknown];
      } catch {
        // Try the next one.
      }
    }
    return [];
  });
}

/** The product a page is about, and whether it was the only candidate. */
export interface FoundProduct {
  node: DataNode;
  /** True when others were just as likely. */
  ambiguous: boolean;
  /** Finds an object that was only referred to by its id. */
  resolve: (value: unknown) => unknown;
}

/**
 * Find the product a page is about.
 *
 * Lists and "related products" are not searched, so a carousel cannot win.
 *
 * @param roots - Top-level objects.
 * @param pageUrls - The page's own addresses.
 * @returns The best candidate, or null.
 */
export function findProduct(roots: readonly unknown[], pageUrls: readonly URL[]): FoundProduct | null {
  const byId = new Map<string, DataNode>();
  const products: DataNode[] = [];
  const queue: unknown[] = [...roots];
  for (let at = 0; at < queue.length && at < MAX_NODES; at += 1) {
    const value = queue[at];
    if (Array.isArray(value)) {
      for (const entry of value.slice(0, MAX_NODES)) queue.push(entry);
    } else if (isNode(value)) {
      const id = value['@id'];
      if (typeof id === 'string' && Object.keys(value).length > 1) byId.set(id, value);
      if (typesOf(value).some((type) => PRODUCT_TYPES.has(type))) products.push(value);
      else queue.push(value['@graph'], value.mainEntity);
    }
  }
  if (products.length === 0) return null;

  const paths = new Set(pageUrls.map((url) => url.pathname.replace(/\/$/, '')));
  const isThisPage = (node: DataNode): boolean =>
    [node.url, node['@id'], node.mainEntityOfPage].some((value) => {
      const link = isNode(value) ? value['@id'] : value;
      if (typeof link !== 'string' || !pageUrls[0]) return false;
      const url = URL.canParse(link, pageUrls[0]) ? new URL(link, pageUrls[0]) : null;
      return url !== null && url.pathname !== '/' && paths.has(url.pathname.replace(/\/$/, ''));
    });
  const score = (node: DataNode): number =>
    (isThisPage(node) ? 4 : 0) + (node.hasVariant ? 2 : 0) + (node.offers ? 1 : 0);

  const ranked = products.map((node) => ({ node, score: score(node) })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const rivals = ranked.filter((entry) => entry.score === best.score);
  const resolve = (value: unknown): unknown =>
    isNode(value) && typeof value['@id'] === 'string' && Object.keys(value).length <= 2
      ? (byId.get(value['@id']) ?? value)
      : value;

  // A page for one variant points at the group that holds the others.
  const group = resolve(listOf(best.node.isVariantOf)[0]);
  const node = isNode(group) && group.hasVariant ? { ...best.node, ...group } : best.node;
  return {
    node,
    ambiguous: new Set(rivals.map((entry) => textIn(entry.node.name).trim().toLowerCase())).size > 1,
    resolve,
  };
}

/**
 * Read a price, however the page wrote it.
 *
 * @param value - A number, or text such as `$1,299.00` or `1.299,00 €`.
 * @returns Integer cents, or null when it is not one clear, positive price.
 */
export function parsePriceCents(value: unknown): number | null {
  let amount: number;
  if (typeof value === 'number') {
    amount = value;
  } else if (typeof value === 'string') {
    const text = value.slice(0, 60).replace(/(\d)[\s\u00A0\u202F'](?=\d{3}(?!\d))/g, '$1');
    const numbers = text.match(/\d[\d.,]*/g) ?? [];
    // "$10 – $20" is a range, and joining its digits would invent a third price.
    if (numbers.length !== 1) return null;
    const digits = numbers[0].replace(/[.,]+$/, '');
    const at = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','));
    const whole = digits.slice(0, at === -1 ? undefined : at);
    const fraction = at === -1 ? '' : digits.slice(at + 1);
    const mark = digits[at];
    if (fraction.length === 3 && (mark === ',' || whole.includes(mark))) {
      amount = Number(digits.replace(/[.,]/g, ''));
    } else if ((fraction.length === 3 && !/[.,]/.test(whole)) || (fraction.length > 3 && mark === ',')) {
      // 1.299 is either a little over one or over a thousand. Wrong by that much is worse than blank.
      return null;
    } else {
      amount = Number(`${whole.replace(/[.,]/g, '')}.${fraction || '0'}`);
    }
  } else {
    return null;
  }
  const cents = Number.isFinite(amount) ? toCents(amount) : 0;
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}

/**
 * The price or price range in a product's offers.
 *
 * @param offers - The `offers` value.
 * @param resolve - Follows references.
 * @returns The range in one currency, or null.
 */
function priceIn(offers: unknown, resolve: FoundProduct['resolve']): PagePrice | null {
  const found: { cents: number; currency: string | null }[] = [];
  const queue = listOf(offers).map(resolve);
  for (let at = 0; at < queue.length && at < MAX_NODES; at += 1) {
    const offer = queue[at];
    if (!isNode(offer)) continue;
    // The struck-through "was" price is published beside the real one.
    const specs = listOf(offer.priceSpecification)
      .filter(isNode)
      .filter((spec) => !/listprice|strikethrough|srp|msrp/i.test(textIn(spec.priceType)));
    const currency = textIn(offer.priceCurrency) || textIn(specs[0]?.priceCurrency);
    const code = /^[a-z]{3}$/i.test(currency.trim()) ? currency.trim().toUpperCase() : null;
    const amounts = [offer.price ?? specs[0]?.price, offer.lowPrice, offer.highPrice];
    const cents = amounts.map((amount) => parsePriceCents(listOf(amount)[0])).filter((value) => value !== null);
    found.push(...cents.map((value) => ({ cents: value, currency: code })));
    if (cents.length === 0) queue.push(...listOf(offer.offers).map(resolve));
  }
  if (found.length === 0) return null;
  // One offer per country is common. Mixing them would make a range out of exchange rates.
  const same = found.filter(({ currency }) => currency === found[0].currency).map(({ cents }) => cents);
  return {
    minCents: same.reduce((a, b) => Math.min(a, b)),
    maxCents: same.reduce((a, b) => Math.max(a, b)),
    currency: found[0].currency,
  };
}

/**
 * The image addresses in a value.
 *
 * @param value - A URL, an ImageObject, or a list of either.
 * @returns The addresses as written.
 */
function imagesIn(value: unknown): string[] {
  return listOf(value).slice(0, 100).flatMap((entry) => {
    const url = isNode(entry) ? listOf(entry.contentUrl ?? entry.url)[0] : entry;
    return typeof url === 'string' && url.trim() ? [url.trim()] : [];
  });
}

/**
 * A barcode, if the page has a real one.
 *
 * Shops put all sorts of things in these properties, and a wrong barcode is a mis-pick in a
 * warehouse, so the check digit has to agree.
 *
 * @param node - A product or offer.
 * @returns The digits, or an empty string.
 */
function barcodeIn(node: DataNode): string {
  for (const key of ['gtin13', 'gtin12', 'gtin14', 'gtin8', 'gtin']) {
    const digits = textIn(node[key]).replace(/[\s-]/g, '');
    if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) continue;
    const sum = [...digits].reverse().reduce((total, digit, at) => total + Number(digit) * (at % 2 ? 3 : 1), 0);
    if (sum % 10 === 0) return digits;
  }
  return '';
}

/**
 * A weight with a unit this platform stores.
 *
 * @param value - A QuantitativeValue, or text such as `1.5 lb`.
 * @returns The weight, or null.
 */
function weightIn(value: unknown): ProductPage['weight'] {
  const entry = listOf(value)[0];
  const text = isNode(entry)
    ? `${textIn(entry.value)} ${textIn(entry.unitCode) || textIn(entry.unitText)}`
    : textIn(entry);
  const match = /^\s*(\d{1,6}(?:\.\d{1,4})?)\s*([a-z]{1,10})\.?\s*$/i.exec(text.slice(0, 60));
  const unit = match ? WEIGHT_UNITS[match[2].toLowerCase()] : undefined;
  const amount = match ? Number(match[1]) : 0;
  return unit && amount > 0 && amount <= 99_999 ? { value: amount, unit } : null;
}

/** Each variant's value for each option, however it was worked out. */
interface Combinations {
  names: string[];
  rows: string[][];
}

/**
 * Work out options from the variants' own properties.
 *
 * @param group - The product.
 * @param variants - Its variants.
 * @returns The combinations, or null when the properties do not tell every variant apart.
 */
function fromProperties(group: DataNode, variants: DataNode[]): Combinations | null {
  const declared = listOf(group.variesBy).map((axis) => textIn(axis).replace(/^.*[/#:]/, '').toLowerCase());
  const axes = [...new Set([...declared.filter((axis) => axis in AXES), ...Object.keys(AXES)])]
    .map((axis) => ({ name: AXES[axis], values: variants.map((variant) => toLine(textIn(variant[axis]), 120)) }))
    .filter(({ values }) => values.every(Boolean) && new Set(values.map((v) => v.toLowerCase())).size > 1)
    .slice(0, MAX_OPTIONS);
  return axes.length > 0
    ? { names: axes.map(({ name }) => name), rows: variants.map((_, at) => axes.map(({ values }) => values[at])) }
    : null;
}

/**
 * Work out options from names such as "Trail Shirt - Red / S", which is all Shopify publishes.
 *
 * @param group - The product.
 * @param variants - Its variants.
 * @returns The combinations with stand-in option names, or null.
 */
function fromNames(group: DataNode, variants: DataNode[]): Combinations | null {
  const prefix = `${toLine(textIn(group.name), 500)} - `.toLowerCase();
  const rows = variants.map((variant) => {
    const name = toLine(textIn(variant.name), 1_000);
    return name.toLowerCase().startsWith(prefix)
      ? name.slice(prefix.length).split(' / ').map((value) => value.trim().slice(0, 120))
      : [];
  });
  const width = rows[0]?.length ?? 0;
  if (width === 0 || width > MAX_OPTIONS) return null;
  if (rows.some((row) => row.length !== width || row.some((value) => !value))) return null;
  return { names: Array.from({ length: width }, (_, at) => `Option ${at + 1}`), rows };
}

/**
 * Read a product's variants.
 *
 * All or nothing: a partial list would look complete to whoever reviews it.
 *
 * @param group - The product.
 * @param resolve - Follows references.
 * @returns Options and variants, and a note when there are versions that could not be read.
 */
function variantsIn(
  group: DataNode,
  resolve: FoundProduct['resolve']
): Pick<ProductFacts, 'options' | 'variants' | 'variantNote'> {
  const none = (variantNote: string | null) => ({ options: [], variants: [], variantNote });
  const nodes = listOf(group.hasVariant).map(resolve).filter(isNode);
  if (nodes.length <= 1) {
    const offers = listOf(group.offers).map(resolve).filter(isNode);
    return none(
      offers.length > 1
        ? 'This page sells more than one version, but does not say what they are. Add options after saving the draft.'
        : null
    );
  }
  if (nodes.length > MAX_PAGE_VARIANTS) {
    return none(`This page sells ${nodes.length} versions, more than we bring over. Import those from a CSV file.`);
  }

  const read = [fromProperties(group, nodes), fromNames(group, nodes)].find(
    (entry) => entry && new Set(entry.rows.map(combinationKey)).size === nodes.length
  );
  if (!read) {
    return none(
      `This page sells ${nodes.length} versions, but does not describe them clearly enough to copy. ` +
        'Add options after saving the draft.'
    );
  }

  const options = read.names.map((name, axis) => {
    // The first spelling wins, because "black" and "Black" are one value here.
    const spellings = new Map<string, string>();
    for (const row of read.rows) {
      const key = row[axis].toLowerCase();
      row[axis] = spellings.get(key) ?? row[axis];
      spellings.set(key, row[axis]);
    }
    return { name, values: [...spellings.values()] };
  });
  const variants = nodes.map((node, at): PageVariant => {
    const offer = listOf(node.offers).map(resolve).find(isNode) ?? {};
    const price = priceIn(node.offers, resolve);
    return {
      options: read.rows[at],
      sku: toLine(textIn(node.sku) || textIn(offer.sku), 100) || null,
      barcode: barcodeIn(node) || barcodeIn(offer) || null,
      priceCents: price && price.minCents === price.maxCents ? price.minCents : null,
      imageUrl: imagesIn(node.image)[0] ?? null,
    };
  });
  return {
    options,
    variants,
    variantNote: read.names[0] === 'Option 1' ? 'This page does not name its options. Give each one a name such as Size.' : null,
  };
}

/**
 * Read everything a product object says.
 *
 * @param found - From {@link findProduct}.
 * @returns The facts. Anything missing is empty.
 */
export function readFacts({ node, resolve }: FoundProduct): ProductFacts {
  const offer = listOf(node.offers).map(resolve).find(isNode) ?? {};
  const nodes = listOf(node.hasVariant).map(resolve).filter(isNode);
  const versions = variantsIn(node, resolve);
  // With several versions, a code belongs to one of them and not to the product.
  const single = nodes.length <= 1 ? (nodes[0] ?? {}) : null;
  const category = textIn(node.category).split('>').at(-1)?.trim() ?? '';
  return {
    name: textIn(node.name),
    description: textIn(node.description) || textIn(nodes[0]?.description),
    vendor: [node.brand, node.manufacturer].map(textIn).find((brand) => brand && !NO_BRAND.test(brand)) ?? '',
    sku: single ? textIn(node.sku) || textIn(offer.sku) || textIn(single.sku) || textIn(node.mpn) : '',
    barcode: single ? barcodeIn(node) || barcodeIn(offer) || barcodeIn(single) : '',
    // Some shops put a taxonomy number or a link here.
    productType: /^(?:\d+|https?:.*)$/i.test(category) ? '' : category,
    weight: weightIn(node.weight) ?? weightIn(single?.weight),
    price: priceIn(node.offers, resolve) ?? priceIn(nodes.flatMap((variant) => listOf(variant.offers)), resolve),
    images: [...imagesIn(node.image), ...nodes.flatMap((variant) => imagesIn(variant.image).slice(0, 1))],
    ...versions,
  };
}
