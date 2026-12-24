/**
 * Where a product is ordered or made: the supplier page a merchant goes back to.
 *
 * The value ends up as an `href` in the admin, so it is checked when it is saved and again when it is
 * rendered. Only https survives: `javascript:` would run in the merchant's session, and a link holding
 * a username and password would put a credential in the database and in the browser's history.
 */

import { AdminApiError } from '@/lib/api/AdminApiError';

/** Longest link stored, matching the check in migration 048. */
export const MAX_SOURCING_URL = 2048;

/** A link that can be stored, or why it cannot. */
export type ParsedSourcingUrl = { url: string | null; error?: undefined } | { url?: undefined; error: string };

/** The page to open for something that was sold, and whose link it is. */
export interface Sourcing {
  url: string | null;
  /** `product` for a variant means it has no link of its own. */
  source: 'variant' | 'product' | null;
}

/**
 * Check a typed link and put it in one form.
 *
 * `printify.com/app/...` without a scheme is what a merchant copies out of some browsers, so it is
 * read as https rather than refused.
 *
 * @param text - What was typed. Blank clears the link.
 * @returns The link to store, or a sentence saying what is wrong with it.
 */
export function parseSourcingUrl(text: string): ParsedSourcingUrl {
  const typed = text.trim();
  if (!typed) return { url: null };

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { error: 'Enter a full web address, such as https://printify.com/app/products/123' };
  }
  if (url.protocol !== 'https:') return { error: 'The link has to start with https://' };
  if (url.username || url.password) return { error: 'Remove the username or password from the link' };
  if (!url.hostname.includes('.')) {
    return { error: 'Enter a full web address, such as https://printify.com/app/products/123' };
  }
  if (url.href.length > MAX_SOURCING_URL) {
    return { error: `The link is too long. The most it can hold is ${MAX_SOURCING_URL} characters.` };
  }
  return { url: url.href };
}

/**
 * Check a link sent to an API route.
 *
 * @param value - The raw body value.
 * @returns The link to store, or null when cleared.
 * @throws {AdminApiError} 400 when it cannot be stored.
 */
export function requireSourcingUrl(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new AdminApiError('The sourcing link must be text', 400);
  const parsed = parseSourcingUrl(value);
  if (parsed.error !== undefined) throw new AdminApiError(parsed.error, 400);
  return parsed.url;
}

/**
 * Describe a stored link for display, refusing one that is not safe to open.
 *
 * @param url - A stored link.
 * @returns The link and the site it opens, or null when there is nothing safe to open.
 */
export function openableSourcing(url: string | null | undefined): { href: string; host: string } | null {
  const parsed = parseSourcingUrl(url ?? '');
  if (!parsed.url) return null;
  return { href: parsed.url, host: new URL(parsed.url).hostname.replace(/^www\./, '') };
}

/**
 * Choose between a variant's link and its product's.
 *
 * @param variantUrl - The variant's own link. Null when it has none, or has since been deleted.
 * @param productUrl - The product's link.
 * @returns The link to open and whose it is.
 */
export function resolveSourcing(variantUrl: string | null, productUrl: string | null): Sourcing {
  if (variantUrl) return { url: variantUrl, source: 'variant' };
  return productUrl ? { url: productUrl, source: 'product' } : { url: null, source: null };
}
