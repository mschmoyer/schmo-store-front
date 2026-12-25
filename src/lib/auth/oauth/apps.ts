/**
 * What we can honestly say about an app that wants in.
 *
 * Any website can publish a document that calls itself Claude. The address it was read from is the one thing
 * it cannot make up, so that is what is shown and what "recognised" is decided on.
 */

import { isLoopbackHost } from '@better-auth/core/utils/host';

/** Matched on the whole host of the `client_id`, port included. */
const RECOGNISED_HOSTS = new Set(['claude.ai', 'chatgpt.com']);

/** Longest name shown. A long one could push the address out of sight. */
const NAME_LENGTH = 60;

/**
 * Where an app comes from.
 *
 * @param clientId - The address of the document it publishes about itself.
 * @returns The host, in punycode if it is not plain letters, or the whole ID if it is not an address.
 */
export function appHost(clientId: string): string {
  try {
    return new URL(clientId).host;
  } catch {
    return clientId;
  }
}

/**
 * Whether an app's address belongs to Claude or ChatGPT.
 *
 * @param clientId - The app.
 * @returns `true` only for an https address on exactly that host.
 */
export function isRecognisedApp(clientId: string): boolean {
  return clientId.toLowerCase().startsWith('https://') && RECOGNISED_HOSTS.has(appHost(clientId));
}

/**
 * Clean up what an app calls itself.
 *
 * @param claimed - From its document.
 * @returns One line without invisible or direction-changing characters, cut to length.
 */
export function appName(claimed: unknown): string {
  const text = typeof claimed === 'string' ? claimed.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim() : '';
  if (!text) return 'Unnamed app';
  return text.length > NAME_LENGTH ? `${text.slice(0, NAME_LENGTH - 1)}…` : text;
}

/** Where the browser goes after an answer. */
export interface ReturnAddress {
  /** The host, or `cursor:` for an app that opens itself. */
  label: string;
  /** Whether that is a program on this computer, which could be any program. */
  local: boolean;
}

/**
 * Describe where an app wants the browser sent.
 *
 * @param redirectUri - Already checked against the app's document.
 * @returns What to show for it.
 */
export function returnAddress(redirectUri: string): ReturnAddress {
  const url = new URL(redirectUri);
  const web = url.protocol === 'https:' || url.protocol === 'http:';
  return { label: web ? url.host : url.protocol, local: !web || isLoopbackHost(url.hostname) };
}
