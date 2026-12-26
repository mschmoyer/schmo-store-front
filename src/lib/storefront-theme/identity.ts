/**
 * Whose shop this is: its logo, its title and its icons.
 *
 * A shop with no icon of its own gets its initial on its brand colour. The fallback used to be the
 * platform's own icon, so every merchant's tab, bookmark and home-screen shortcut carried our logo.
 */

import { parseHex, toHex } from './color';
import { pageBackgroundSrc } from './page-background';
import type { ResolvedTheme } from './types';

/** An uploaded image, which `/api/media` can also serve as a square PNG. */
const UPLOADED = /^\/api\/media\/[0-9a-f-]{36}(\.\w+)?$/i;

/** Icons one address may have drawn in ten minutes. Loose, because an office shares an address. */
export const ICON_DRAWS = 600;

/** The sizes `/api/media?icon=` and `/api/shop-icon` will draw. */
export const ICON_SIZES = { tab: 32, home: 180, android: 192 } as const;

/** @returns Whether `size` is one we draw. */
export function isIconSize(size: number): boolean {
  return (Object.values(ICON_SIZES) as number[]).includes(size);
}

/**
 * The shop's logo.
 *
 * @param theme - The resolved theme
 * @returns A same-origin path or https URL, or an empty string
 */
export function shopLogo(theme: ResolvedTheme): string {
  return pageBackgroundSrc(theme.identity?.logo);
}

/**
 * What browser tabs, bookmarks and search results call the home page.
 *
 * @param theme - The resolved theme
 * @param fallback - Used until the merchant writes one
 * @returns The title
 */
export function shopTitle(theme: ResolvedTheme, fallback: string): string {
  return theme.identity?.title?.trim() || fallback;
}

/**
 * The letter that stands for a shop.
 *
 * @param name - The shop's name
 * @returns One of A-Z or 0-9, or an empty string when the name starts in a script the drawing route
 *   has no font for
 */
export function shopInitial(name: string): string {
  const first = name.normalize('NFKD').match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? '';
  return /^[A-Z0-9]$/.test(first) ? first : '';
}

/**
 * Every icon link a shop needs.
 *
 * An upload is asked for as a PNG in the size wanted: uploads are stored as WebP, which iOS does not
 * accept as a home-screen icon. The home-screen one is laid on the page colour, since iOS paints
 * see-through pixels black. An image on another site is linked as it is.
 *
 * @param theme - The resolved theme
 * @param name - The shop's name
 * @returns One URL per use
 */
export function shopIcons(
  theme: ResolvedTheme,
  name: string,
): Record<keyof typeof ICON_SIZES, string> {
  const own = pageBackgroundSrc(theme.identity?.icon);
  const app = pageBackgroundSrc(theme.identity?.appIcon);
  /** Six bare digits, whichever of the three lengths the merchant typed. */
  const hex = (color: string): string => toHex(parseHex(color) ?? { r: 17, g: 18, b: 20 }).slice(1);

  const url = (src: string, use: keyof typeof ICON_SIZES): string => {
    const size = ICON_SIZES[use];
    if (!src) {
      const { color, colorOnBrand } = theme.brand;
      return `/api/shop-icon?size=${size}&letter=${shopInitial(name)}&ground=${hex(color)}&ink=${hex(colorOnBrand)}`;
    }
    if (!UPLOADED.test(src)) return src;
    return `${src}?icon=${size}${use === 'tab' ? '' : `&on=${hex(theme.brand.surface)}`}`;
  };

  return { tab: url(own || app, 'tab'), home: url(app || own, 'home'), android: url(app || own, 'android') };
}
