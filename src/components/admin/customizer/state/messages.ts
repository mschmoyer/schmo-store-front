/**
 * The customizer half of the preview protocol (spec section 10).
 *
 * Kept as pure functions with no DOM dependency so the exact payload shape can
 * be asserted in a unit test — this is a contract with another track, and a
 * silent rename here would break their renderer with no compile error.
 *
 * Direction of travel:
 *
 *   parent -> iframe   `{ source: 'rebelshops-customizer', type: 'theme:update',    payload }`
 *                      `{ source: 'rebelshops-customizer', type: 'sections:update', payload }`
 *                      `{ source: 'rebelshops-customizer', type: 'draft:saved',     payload }`
 *   iframe -> parent   `{ source: 'rebelshops-storefront', type: 'ready',         storeId, path }`
 *                      `{ source: 'rebelshops-storefront', type: 'section:click', id, path }`
 *
 * `path` is where the preview is. Links in it work, so a merchant can walk to a page other than the
 * one being edited, whose sections often have the same ids.
 *
 * `event.origin` is checked on both sides. Ours is checked in
 * {@link parseStorefrontMessage}; the iframe's is checked in
 * `src/components/store/theme/PreviewBridge.tsx`.
 */

import type { Section, StorefrontThemeInput } from '@/lib/storefront-theme';

/** The `source` field we stamp on everything we send. */
export const CUSTOMIZER_SOURCE = 'rebelshops-customizer';

/** The `source` field the storefront stamps on everything it sends us. */
export const STOREFRONT_SOURCE = 'rebelshops-storefront';

export interface ThemeUpdateMessage {
  source: typeof CUSTOMIZER_SOURCE;
  type: 'theme:update';
  payload: StorefrontThemeInput;
}

export interface SectionsUpdateMessage {
  source: typeof CUSTOMIZER_SOURCE;
  type: 'sections:update';
  payload: Section[];
}

export interface DraftSavedMessage {
  source: typeof CUSTOMIZER_SOURCE;
  type: 'draft:saved';
  /** The preview URL, carrying a token that is still valid. */
  payload: string;
}

export type OutboundMessage = ThemeUpdateMessage | SectionsUpdateMessage | DraftSavedMessage;

export type InboundMessage =
  | { type: 'ready'; storeId?: string; path?: string }
  | { type: 'section:click'; id: string; path?: string };

/**
 * Build the `theme:update` message.
 * @param theme - The working draft theme patch
 * @returns A message ready for `postMessage`
 */
export function themeUpdateMessage(theme: StorefrontThemeInput): ThemeUpdateMessage {
  return { source: CUSTOMIZER_SOURCE, type: 'theme:update', payload: theme };
}

/**
 * Build the `sections:update` message.
 * @param sections - The working draft section list
 * @returns A message ready for `postMessage`
 */
export function sectionsUpdateMessage(sections: Section[]): SectionsUpdateMessage {
  return { source: CUSTOMIZER_SOURCE, type: 'sections:update', payload: sections };
}

/**
 * Build the `draft:saved` message: the server now holds section content the
 * preview has not rendered yet.
 * @param previewSrc - The current preview URL
 * @returns A message ready for `postMessage`
 */
export function draftSavedMessage(previewSrc: string): DraftSavedMessage {
  return { source: CUSTOMIZER_SOURCE, type: 'draft:saved', payload: previewSrc };
}

/**
 * Validate and narrow a message that arrived from the preview iframe.
 *
 * Returns null for anything that is not a well-formed storefront message from
 * the expected origin — including messages from browser extensions, from other
 * embedded frames, and from a page that merely guessed our `type` strings.
 *
 * @param data - The raw `event.data`
 * @param origin - The raw `event.origin`
 * @param expectedOrigin - The origin the iframe is allowed to speak from
 * @returns The narrowed message, or null when it must be ignored
 */
export function parseStorefrontMessage(
  data: unknown,
  origin: string,
  expectedOrigin: string,
): InboundMessage | null {
  if (origin !== expectedOrigin) return null;
  if (typeof data !== 'object' || data === null) return null;

  const message = data as Record<string, unknown>;
  if (message.source !== STOREFRONT_SOURCE) return null;

  const path = typeof message.path === 'string' ? { path: message.path } : {};

  if (message.type === 'ready') {
    return {
      type: 'ready',
      ...path,
      ...(typeof message.storeId === 'string' ? { storeId: message.storeId } : {}),
    };
  }

  if (message.type === 'section:click' && typeof message.id === 'string' && message.id) {
    return { type: 'section:click', id: message.id, ...path };
  }

  return null;
}
