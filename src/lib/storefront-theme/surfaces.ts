/**
 * Surfaces: coloured grounds that carry their own inks.
 *
 * A component never picks a text colour. It reads `--st-text`, `--st-brand` and the rest, and the
 * renderer re-points those tokens inside `[data-surface="…"]`. So a paper card on a navy page, or a
 * section type written next year, is readable without any colour code of its own.
 *
 * Every ink here is walked to 4.5:1 against the ground it lands on. A merchant's choice of text
 * colour is a preference, never a way to publish something unreadable.
 */

import {
  CONTRAST_TEXT,
  CONTRAST_UI,
  adjustLightness,
  contrastRatio,
  deriveBrandStates,
  deriveStrongBorder,
  isDark,
  isHexColor,
  mix,
  pickOnColor,
  worstContrast,
} from './color';
import { ensureOverImage, type PageBackground } from './page-background';
import { cardHasOwnInk, deriveTokens, paletteInks } from './resolve';
import type { GroundId, ResolvedTheme, SurfaceId, ThemeSurface } from './types';

/** Below this a filled button melts into the ground it sits on. */
const FILL_VISIBLE = 1.5;

/** Every colour that changes with the ground under it. */
export interface SurfaceTokens {
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  text: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  brand: string;
  brandHover: string;
  brandActive: string;
  onBrand: string;
  brandInk: string;
  /** Taglines. Absent where nothing sets it apart from `brandInk`. */
  noteInk?: string;
  noteInkLarge: string;
  success: string;
  warning: string;
  danger: string;
}

/**
 * Read a merchant's settings for one surface.
 *
 * @param theme - The resolved theme
 * @param id - Which ground
 * @returns The stored choices; empty for the page and the brand surface, which have none
 */
function choices(theme: ResolvedTheme, id: GroundId): ThemeSurface {
  if (id === 'page' || id === 'brand') return {};
  return theme.surfaces?.[id] ?? {};
}

/**
 * The colour of a ground.
 *
 * @param theme - The resolved theme
 * @param id - Which ground
 * @returns A hex colour, or null for a surface the merchant has not set up
 */
export function surfaceGround(theme: ResolvedTheme, id: GroundId): string | null {
  switch (id) {
    case 'page':
      return theme.brand.surface;
    case 'card':
      return theme.brand.surfaceRaised;
    case 'brand':
      return theme.brand.color;
    default: {
      const background = theme.surfaces?.[id]?.background;
      return background && isHexColor(background) ? background : null;
    }
  }
}

/**
 * Turn a stored surface choice into one that can be painted.
 *
 * @param theme - The resolved theme
 * @param id - The merchant's choice
 * @param fallback - Used when that surface has no colour yet
 * @returns A ground that exists
 */
export function usableGround<T extends GroundId>(
  theme: ResolvedTheme,
  id: GroundId,
  fallback: T,
): GroundId | T {
  return surfaceGround(theme, id) ? id : fallback;
}

/**
 * Pick the ink for a ground: the merchant's own, else whichever palette colour already reads there.
 *
 * The page colour is a candidate because it is usually the best ink a palette has for the opposite
 * ground: navy on paper, for a navy page.
 *
 * @param theme - The resolved theme
 * @param grounds - Every colour the ink will sit on
 * @param preferred - The merchant's choice, if any
 * @returns A hex colour that may still need lifting
 */
function inkFor(theme: ResolvedTheme, grounds: string[], preferred?: string): string {
  if (preferred && isHexColor(preferred)) return preferred;
  const { text, surface } = theme.brand;
  const reads = [text, surface].find((color) => worstContrast(color, grounds) >= CONTRAST_TEXT);
  if (reads) return reads;
  const { dark, light } = paletteInks(theme);
  return pickOnColor(grounds, dark, light);
}

/**
 * Derive every ink for one ground.
 *
 * @param theme - The resolved theme
 * @param id - Which ground
 * @param image - An image behind this ground's text, already veiled by `imageBehind`
 * @returns The tokens, or null for a surface the merchant has not set up
 */
export function surfaceTokens(
  theme: ResolvedTheme,
  id: GroundId,
  image: PageBackground | null = null,
): SurfaceTokens | null {
  const ground = surfaceGround(theme, id);
  if (!ground) return null;

  const root = deriveTokens(theme);
  // Exactly the page's own values, so a card in a shop that never asked for this is unchanged.
  if (!image && (id === 'page' || (id === 'card' && !cardHasOwnInk(theme)))) return root;

  const { text: chosen, accent, note } = choices(theme, id);
  const isBrand = id === 'brand';
  const seed = isBrand ? root.onBrand : id === 'page' ? theme.brand.text : inkFor(theme, [ground], chosen);
  const { dark, light } = paletteInks(theme);
  // `ensureContrast` walks an ink one way, chosen by lightness. On a mid-tone that can be the wrong
  // way, so an ink that never arrives is swapped for whichever end of the palette does.
  const lift = (color: string, on: string[], target = CONTRAST_TEXT): string => {
    const lifted = ensureOverImage(color, on, image, target);
    const all = [...on, ...(image?.grounds ?? [])];
    return worstContrast(lifted, all) >= target ? lifted : pickOnColor(all, dark, light, target);
  };

  // The inset shade steps towards the ink, as it does on the page, unless that costs readability.
  const ink = lift(seed, [ground]);
  const inset = isDark(ground) ? adjustLightness(ground, -0.025) : mix(ground, ink, 0.045);
  const sunken =
    contrastRatio(ink, inset) >= CONTRAST_TEXT
      ? inset
      : mix(ground, isDark(ink) ? '#ffffff' : '#000000', 0.06);
  const grounds = [ground, sunken];

  const text = lift(ink, grounds);
  const border = id === 'page' ? theme.brand.border : mix(ground, text, 0.18);

  let fill = isBrand ? root.onBrand : accent && isHexColor(accent) ? accent : root.brand;
  let onFill = isBrand ? root.brand : root.onBrand;
  if (!isBrand && contrastRatio(fill, ground) < FILL_VISIBLE) {
    fill = text;
    onFill = ground;
  } else if (!isBrand && fill !== root.brand) {
    onFill = pickOnColor([fill], dark, light);
  }
  const states = deriveBrandStates(fill, ground, onFill);
  const tagline = !isBrand && note && isHexColor(note) ? note : fill;

  return {
    surface: ground,
    surfaceRaised: ground,
    surfaceSunken: sunken,
    text,
    textMuted: lift(id === 'page' ? theme.brand.textMuted : mix(ground, text, 0.74), grounds),
    border,
    borderStrong: lift(deriveStrongBorder(border, ground, text), grounds, CONTRAST_UI),
    brand: fill,
    brandHover: states.hover,
    brandActive: states.active,
    onBrand: onFill,
    brandInk: lift(fill, grounds),
    noteInk: lift(tagline, grounds),
    noteInkLarge: lift(tagline, grounds, CONTRAST_UI),
    success: lift(theme.brand.success, grounds),
    warning: lift(theme.brand.warning, grounds),
    danger: lift(theme.brand.danger, grounds),
  };
}

/** The surfaces a merchant can put something on right now, in the order the editor lists them. */
export function availableSurfaces(theme: ResolvedTheme): SurfaceId[] {
  return (['card', 'brand', 'one', 'two'] as const).filter((id) => surfaceGround(theme, id));
}
