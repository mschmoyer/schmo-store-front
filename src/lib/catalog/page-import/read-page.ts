/**
 * Turning a fetched product page into something a merchant can review.
 *
 * Sources are read best first and each field takes the first answer: schema.org data the shop
 * publishes for search engines, then the tags it publishes for link previews, then the page itself.
 * No AI is involved. `docs/product-page-import.md` says why, and what would change that.
 */

import { AdminApiError } from '@/lib/api/AdminApiError';
import { parsePublicUrl } from '@/lib/net/public-url';

import { readHtml, type PageParts } from './read-html';
import { findProduct, parseJsonLd, parsePriceCents, readFacts, type ProductFacts } from './schema-org';
import { toLine, toPlainText } from './text';
import type { FactSource, PageField, PageImage, PagePrice, PageVariant, ProductPage } from './types';

/** Most images offered for review. */
const MAX_IMAGES = 30;

/** What a page says when it is checking for robots instead of showing a product. */
const CHALLENGE =
  /just a moment|attention required|robot check|are you (?:a )?(?:human|robot)|verify (?:that )?you|access denied|captcha|pardon our interruption/i;

/** Where a site sends someone who has to sign in first, and what that page is called. */
const SIGN_IN_PATH = /\/(?:log-?in|sign-?in|password|auth)(?:[/.]|$)/i;
const SIGN_IN_TITLE = /^(?:log ?in|sign ?in|password (?:required|protected))\b|\b(?:please|must) (?:log|sign) in\b/i;

/** Words that make a promise only the shop that wrote them can keep. */
const PROMISES =
  /\b(?:free|fast|next[- ]day|same[- ]day)\s+(?:shipping|delivery|returns?)|\breturns?\b|\brefunds?\b|\bwarrant(?:y|ies)\b|\bguarantee[ds]?\b|\bships? (?:in|within)\b/i;

/**
 * Decode a page's bytes.
 *
 * @param body - The bytes.
 * @param contentType - The `Content-Type` header, which beats what the page says about itself.
 * @returns The text. An unknown or missing encoding is read as UTF-8.
 */
export function decodePage(body: Buffer, contentType: string): string {
  const declared =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]{0,200}?charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 2_048).toString('latin1'))?.[1];
  try {
    return new TextDecoder(declared ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

/**
 * Drop the shop's name from the end of a page title.
 *
 * @param title - For example "Trail Cap | Northwind".
 * @param siteName - The shop's name, when the page gives it.
 * @param host - The page's host, whose first label is usually the same name.
 * @returns The product's part of the title.
 */
function withoutSiteName(title: string, siteName: string, host: string): string {
  const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const match = /^(.+)\s[|–—:-]\s(.+)$/.exec(title);
  if (!match) return title;
  const names = [siteName, host.replace(/^www\./, '').split('.')[0], host.replace(/^www\./, '')].map(plain);
  return names.includes(plain(match[2])) ? match[1].trim() : title;
}

/**
 * The part of an image address that says which picture it is.
 *
 * Shops list the same photo at several sizes, which would fill the review with copies.
 *
 * @param url - The address.
 * @returns A key two sizes of one photo share.
 */
function pictureKey(url: URL): string {
  const query = new URLSearchParams(url.search);
  for (const name of ['width', 'height', 'w', 'h', 'q', 'quality', 'v', 'format', 'fm', 'fit', 'crop', 'dpr', 'auto']) {
    query.delete(name);
  }
  const path = url.pathname.replace(/[_-](?:\d{2,4}x\d{0,4}|x\d{2,4}|pico|icon|thumb|small|compact|medium|large|grande|master)(?=\.\w+$)/i, '');
  return `${url.host}${path}?${query}`;
}

/**
 * Gather the page's images, each once, its own product photos first.
 *
 * Addresses go through the same rules as the page's own. The review screen shows them in the
 * merchant's browser, and copying one later makes the server fetch it.
 *
 * @param main - Images named as the product's.
 * @param others - Other images on the page.
 * @param base - What relative addresses are relative to.
 * @returns The images, and a way to find one from the address the page used.
 */
function gatherImages(
  main: readonly string[],
  others: readonly string[],
  base: URL
): { images: PageImage[]; find: (raw: string | null) => string | null } {
  const byKey = new Map<string, PageImage>();
  const parse = (raw: string): URL | null => {
    const url = parsePublicUrl(raw, base);
    return url && !/\.(?:svg|ico|pdf|mp4|webm)$/i.test(url.pathname) ? url : null;
  };
  for (const [list, isMain] of [[main, true], [others, false]] as const) {
    for (const raw of list) {
      const url = parse(raw);
      if (url && byKey.size < MAX_IMAGES && !byKey.has(pictureKey(url))) {
        byKey.set(pictureKey(url), { url: url.href, main: isMain });
      }
    }
  }
  return {
    images: [...byKey.values()],
    find: (raw) => {
      const url = raw ? parse(raw) : null;
      return url ? (byKey.get(pictureKey(url))?.url ?? null) : null;
    },
  };
}

/**
 * The price in a page's link-preview tags.
 *
 * @param tag - Reads a tag.
 * @returns The price, or null.
 */
function taggedPrice(tag: (...names: string[]) => string): PagePrice | null {
  const cents = parsePriceCents(tag('product:sale_price:amount', 'product:price:amount', 'og:price:amount'));
  const currency = tag('product:sale_price:currency', 'product:price:currency', 'og:price:currency').trim().toUpperCase();
  return cents === null
    ? null
    : { minCents: cents, maxCents: cents, currency: /^[A-Z]{3}$/.test(currency) ? currency : null };
}

/**
 * Collect what the merchant should be told.
 *
 * @param page - The page as read.
 * @param facts - What structured data said, when there was any.
 * @param ambiguous - Whether several products were equally likely.
 * @returns The warnings.
 */
function warningsFor(page: ProductPage, facts: ProductFacts[], ambiguous: boolean): string[] {
  const warnings: string[] = [];
  if (facts.length === 0) {
    warnings.push(
      'This page does not publish product data we can rely on, so these details come from its title and tags. Check each one.'
    );
  }
  if (ambiguous) {
    warnings.push('This page lists several products and we took the first. Check that it is the one you meant.');
  }
  const note = facts.find((entry) => entry.variantNote)?.variantNote;
  if (note) warnings.push(note);
  if (PROMISES.test(page.description)) {
    warnings.push(
      'The description may mention delivery, returns or a warranty. Those are the other shop’s terms, so edit them before you publish.'
    );
  }
  if (page.images.length === 0) warnings.push('We found no images we can use on this page.');
  return warnings;
}

/**
 * Read a product page.
 *
 * @param html - The page. Untrusted.
 * @param url - Where it was found, after redirects.
 * @returns The product as the page describes it.
 * @throws {AdminApiError} 422 when the page holds nothing usable, or is a robot check or a sign-in.
 */
export function readProductPage(html: string, url: URL): ProductPage {
  const parts: PageParts = readHtml(html);
  const base = (parts.base && parsePublicUrl(parts.base, url)) || url;
  const canonical = parts.canonical ? parsePublicUrl(parts.canonical, base) : null;
  const pageUrls = canonical ? [url, canonical] : [url];

  const found = [findProduct(parseJsonLd(parts.jsonLd), pageUrls), findProduct(parts.microdata, pageUrls)].filter(
    (entry) => entry !== null
  );
  const facts = found.map(readFacts);
  const tag = (...names: string[]): string => names.map((name) => parts.meta.get(name)?.[0]).find(Boolean) ?? '';
  const siteName = toLine(tag('og:site_name'), 200);

  // Some sites answer 200 for these. What came back is a gate, and its text is not a product.
  if (facts.length === 0 && CHALLENGE.test(`${parts.title} ${parts.heading}`)) {
    throw new AdminApiError('That site does not let automated tools read this page.', 422);
  }
  if (facts.length === 0 && (SIGN_IN_PATH.test(url.pathname) || SIGN_IN_TITLE.test(toLine(parts.title, 200)))) {
    throw new AdminApiError('That page needs a sign-in, so we cannot read it.', 422);
  }

  const sources: ProductPage['sources'] = {};
  /** The first usable answer, and a note of where it came from. */
  const pick = (
    field: PageField,
    fromFacts: (facts: ProductFacts) => string,
    fallbacks: readonly [FactSource, string][],
    clean: (raw: string) => string
  ): string => {
    const answers = [...facts.map((entry) => ['data', fromFacts(entry)] as [FactSource, string]), ...fallbacks];
    for (const [source, raw] of answers) {
      const value = clean(raw);
      if (value) {
        sources[field] = source;
        return value;
      }
    }
    return '';
  };

  const line = (limit: number) => (raw: string) => toLine(raw, limit);
  const title = (raw: string): string => withoutSiteName(toLine(raw, 300), siteName, url.hostname);
  const name = pick(
    'name',
    (entry) => toLine(entry.name, 300),
    [['tags', title(tag('og:title', 'twitter:title'))], ['text', toLine(parts.heading, 300)], ['text', title(parts.title)]],
    line(300)
  );
  if (!name) {
    throw new AdminApiError('We could not find a product on that page. Check that the link opens one product.', 422);
  }

  const { images, find } = gatherImages(
    [
      ...facts.flatMap((entry) => entry.images),
      ...(parts.meta.get('og:image:secure_url') ?? parts.meta.get('og:image') ?? []),
      ...(parts.meta.get('twitter:image') ?? []),
    ],
    parts.images,
    base
  );
  const versions = facts.find((entry) => entry.variants.length > 0);
  const weight = facts.map((entry) => entry.weight).find(Boolean) ?? null;
  if (weight) sources.weight = 'data';

  const page: ProductPage = {
    url: url.href,
    name,
    description: pick(
      'description',
      (entry) => entry.description,
      [['tags', tag('og:description', 'twitter:description')], ['tags', tag('description')]],
      (raw) => toPlainText(raw, 20_000)
    ),
    vendor: pick('vendor', (entry) => entry.vendor, [['tags', tag('product:brand', 'og:brand')]], line(200)),
    sku: versions ? '' : pick('sku', (entry) => entry.sku, [['tags', tag('product:retailer_item_id')]], line(100)),
    barcode: versions ? '' : pick('barcode', (entry) => entry.barcode, [], line(14)),
    productType: pick('productType', (entry) => entry.productType, [['tags', tag('product:category')]], line(200)),
    weight,
    price: facts.map((entry) => entry.price).find(Boolean) ?? taggedPrice(tag),
    images,
    options: versions?.options ?? [],
    variants: (versions?.variants ?? []).map((variant: PageVariant) => ({ ...variant, imageUrl: find(variant.imageUrl) })),
    sources,
    warnings: [],
  };
  page.warnings = warningsFor(page, facts, found[0]?.ambiguous ?? false);
  return page;
}
