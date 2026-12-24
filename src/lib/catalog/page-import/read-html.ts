/**
 * One pass over a page's HTML, collecting the parts that can describe a product.
 */

import { isBlock, walkHtml } from './walk-html';

/** A schema.org object, from JSON-LD or rebuilt from microdata. Untrusted: check every value's type. */
export type DataNode = Record<string, unknown>;

/** What one page contained. */
export interface PageParts {
  /** The contents of each JSON-LD script. */
  jsonLd: string[];
  /** Top-level microdata items, in JSON-LD's shape. */
  microdata: DataNode[];
  /** `<meta>` content by lower-case name or property. Repeats are kept in order. */
  meta: Map<string, string[]>;
  title: string;
  heading: string;
  canonical: string | null;
  base: string | null;
  /** Images in the page body, best source first, small and decorative ones left out. */
  images: string[];
}

/* Most of each thing to keep. A real page is far below all of these; a hostile one is held to them. */
const MAX_SCRIPTS = 60;
const MAX_ITEMS = 2_000;
const MAX_TEXT = 50_000;
const MAX_CAPTURES = 20;
const MAX_REPEATS = 60;
const MAX_IMAGES = 60;

/** Collects an element's text, then hands it over when the element ends. */
interface Capture {
  text: string;
  limit: number;
  done: (text: string) => void;
}

/** An element that is still open. */
interface OpenElement {
  /** Whether this element started a microdata item. */
  isItem: boolean;
  capture: Capture | null;
}

/** Which attribute carries an `itemprop` value, for tags where it is not the text. */
const VALUE_ATTRIBUTE: Record<string, string> = {
  a: 'href', area: 'href', link: 'href', img: 'src', source: 'src', embed: 'src', iframe: 'src',
  object: 'data', data: 'value', meter: 'value', meta: 'content',
};

/** The schema.org properties worth keeping. A page chooses its own names, so only known ones are used. */
const PROPERTIES = new Set([
  'name', 'description', 'image', 'url', 'contentUrl', 'sku', 'mpn', 'gtin', 'gtin8', 'gtin12', 'gtin13',
  'gtin14', 'brand', 'manufacturer', 'category', 'weight', 'value', 'unitCode', 'unitText', 'offers',
  'price', 'lowPrice', 'highPrice', 'priceCurrency', 'color', 'size', 'material', 'pattern', 'hasVariant',
  'variesBy', 'mainEntity',
]);

/**
 * Add a value to a microdata item, making a list when a property repeats.
 *
 * @param item - The item.
 * @param names - The `itemprop` attribute: one or more names.
 * @param value - The value.
 */
function addProperty(item: DataNode, names: string, value: unknown): void {
  for (const name of names.split(/\s+/)) {
    if (!PROPERTIES.has(name)) continue;
    const held = item[name];
    if (held === undefined) item[name] = value;
    else if (!Array.isArray(held)) item[name] = [held, value];
    else if (held.length < MAX_REPEATS) held.push(value);
  }
}

/**
 * The largest image a `srcset` offers.
 *
 * @param srcset - The attribute.
 * @returns Its URL, or null.
 */
function largest(srcset: string | undefined): string | null {
  let best: { url: string; size: number } | null = null;
  // A URL may itself contain a comma, so candidates are split on a comma followed by space.
  for (const candidate of (srcset ?? '').slice(0, 20_000).split(/,\s+/)) {
    const [url, descriptor] = candidate.trim().split(/\s+/);
    const size = Number.parseFloat(descriptor ?? '1') || 1;
    if (url && (!best || size > best.size)) best = { url, size };
  }
  return best?.url ?? null;
}

/**
 * The address of an `<img>` that could be a product photo.
 *
 * @param attributes - The tag's attributes.
 * @returns Its URL, or null for one that is small, inline or named like decoration.
 */
function photoUrl(attributes: Record<string, string>): string | null {
  const url =
    largest(attributes.srcset ?? attributes['data-srcset']) ??
    attributes['data-src'] ?? attributes['data-original'] ?? attributes.src;
  const small = [attributes.width, attributes.height].some((edge) => Number.parseInt(edge ?? '', 10) < 200);
  if (!url || url.length > 2_048 || small || url.startsWith('data:')) return null;
  return /logo|icon|sprite|avatar|badge|payment|flag|pixel|placeholder|spinner|loading/i.test(url) ? null : url;
}

/**
 * Read a page.
 *
 * @param html - The page. Untrusted, and possibly not HTML at all.
 * @returns What was found.
 */
export function readHtml(html: string): PageParts {
  const parts: PageParts = {
    jsonLd: [], microdata: [], meta: new Map(), title: '', heading: '', canonical: null, base: null, images: [],
  };
  const open: OpenElement[] = [];
  const captures: Capture[] = [];
  const items: DataNode[] = [];
  let itemCount = 0;
  let svgDepth = 0;

  const write = (text: string): void => {
    for (const capture of captures) {
      if (capture.text.length < capture.limit) capture.text += text;
    }
  };

  /** What this element's text is for, if anything, once `<meta>` and the like have been dealt with. */
  const readTag = (name: string, attributes: Record<string, string>): Capture['done'] | null => {
    switch (name) {
      case 'meta': {
        const key = (attributes.property ?? attributes.name ?? '').trim().toLowerCase();
        const held = parts.meta.get(key) ?? [];
        if (key && attributes.content && held.length < MAX_REPEATS) {
          parts.meta.set(key, held);
          held.push(attributes.content);
        }
        return null;
      }
      case 'link':
        if (/\bcanonical\b/i.test(attributes.rel ?? '')) parts.canonical ??= attributes.href ?? null;
        return null;
      case 'base':
        parts.base ??= attributes.href ?? null;
        return null;
      case 'img': {
        const url = photoUrl(attributes);
        if (url && parts.images.length < MAX_IMAGES && !parts.images.includes(url)) parts.images.push(url);
        return null;
      }
      case 'script':
        return /^\s*application\/ld\+json/i.test(attributes.type ?? '') && parts.jsonLd.length < MAX_SCRIPTS
          ? (text) => parts.jsonLd.push(text)
          : null;
      case 'title':
        // An inline SVG has a <title> of its own.
        return parts.title || svgDepth > 0 ? null : (text) => { parts.title ||= text; };
      case 'h1':
        return parts.heading ? null : (text) => { parts.heading ||= text; };
      default:
        return null;
    }
  };

  /** Read an element's microdata attributes. Returns what its text is for, if it is a value. */
  const readMicrodata = (
    name: string,
    attributes: Record<string, string>,
    element: OpenElement
  ): Capture['done'] | null => {
    const property = attributes.itemprop;
    const parent = items.at(-1);
    if ('itemscope' in attributes && itemCount < MAX_ITEMS) {
      itemCount += 1;
      const item: DataNode = { '@type': (attributes.itemtype ?? '').split(/\s+/).filter(Boolean) };
      if (property && parent) addProperty(parent, property, item);
      else parts.microdata.push(item);
      items.push(item);
      element.isItem = true;
      return null;
    }
    if (!property || !parent) return null;
    const attribute = VALUE_ATTRIBUTE[name];
    const value = attributes.content ?? (attribute ? attributes[attribute] : undefined);
    if (value !== undefined) addProperty(parent, property, value);
    return value !== undefined || attribute ? null : (text) => addProperty(parent, property, text);
  };

  walkHtml(html, {
    open(name, attributes) {
      if (name === 'svg') svgDepth += 1;
      if (isBlock(name)) write('\n');

      const element: OpenElement = { isItem: false, capture: null };
      const uses = [readTag(name, attributes), readMicrodata(name, attributes, element)].filter((use) => use !== null);
      if (uses.length > 0 && captures.length < MAX_CAPTURES) {
        element.capture = {
          text: '',
          // Half of a JSON document is worth nothing, so a script is kept whole.
          limit: name === 'script' ? Infinity : MAX_TEXT,
          done: (text) => uses.forEach((use) => use(text)),
        };
        captures.push(element.capture);
      }
      open.push(element);
    },
    text: write,
    close(name) {
      if (name === 'svg') svgDepth -= 1;
      const element = open.pop();
      if (element?.capture) {
        captures.pop();
        element.capture.done(element.capture.text);
      }
      if (element?.isItem) items.pop();
      if (isBlock(name)) write('\n');
    },
  });
  return parts;
}
