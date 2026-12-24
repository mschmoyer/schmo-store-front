/**
 * A first colour for a surface nobody has set up, taken from the shop's own palette.
 */

import {
  contrastRatio,
  isDark,
  mix,
  paletteInks,
  type ResolvedTheme,
} from '@/lib/storefront-theme';

/** Closer to the page than this and a new surface looks like nothing happened. */
const VISIBLE = 1.08;

/**
 * Suggest a background.
 *
 * Surface one is the opposite of the page, for contrast; surface two is a quiet tint of the brand
 * colour, for sections that should only step forward a little.
 *
 * @param theme - The resolved theme
 * @param id - Which surface
 * @returns A hex colour
 */
export function suggestSurface(theme: ResolvedTheme, id: 'one' | 'two'): string {
  const { surface: page, color: brand, text } = theme.brand;
  const { dark, light } = paletteInks(theme);

  if (id === 'one') return isDark(page) ? mix(light, brand, 0.05) : mix(dark, brand, 0.08);

  const tint = mix(page, brand, isDark(page) ? 0.24 : 0.14);
  return contrastRatio(tint, page) >= VISIBLE ? tint : mix(page, text, 0.1);
}
