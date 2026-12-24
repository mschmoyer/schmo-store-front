/**
 * The page background image: which URL is safe to paint, and how much of it may show.
 *
 * The picture is unknown to us and page text sits directly on it, so the page colour is laid over
 * it as a veil. {@link pageBackground} works out the least veil that text can survive, and
 * {@link ensureOverImage} then holds every ink to the lightest and darkest result. Both follow the
 * theme, so the customizer preview repaints without a round trip.
 */

import {
  CONTRAST_TEXT,
  ensureContrast,
  hexToOklch,
  parseHex,
  scrimFloor,
  toHex,
  worstContrast,
} from './color';
import type {
  PageBackgroundFit,
  PageBackgroundFocus,
  StorefrontTheme,
  ThemePageBackground,
} from './types';

/** Browsers round opacity to 8 bits, so the veil painted can be a shade thinner than the one asked for. */
const VEIL_SLACK = 0.01;

/** A page background that will actually be painted. */
export interface PageBackground {
  /** Same-origin path or `https:` URL. Not yet escaped for CSS. */
  src: string;
  /** Replaces `src` on a phone; empty when the merchant did not choose one. */
  phoneSrc: string;
  fit: PageBackgroundFit;
  focus: PageBackgroundFocus;
  tileSize: number;
  /** Opacity 0..1 of the page colour over the image: the merchant's choice, or `floor` if higher. */
  veil: number;
  /** The least veil at which text can reach 4.5:1 over any image. */
  floor: number;
  /** Black or white: the ink `floor` was worked out for, so one that always reads. */
  ink: string;
  /**
   * What the veil makes of a white pixel and of a black one; every other pixel lies between.
   * Empty when a mid-tone page colour needs a veil that hides the image altogether.
   */
  grounds: string[];
}

/**
 * Reduce a merchant-supplied image reference to one the storefront may load.
 *
 * Resolved the way a browser would, because `/\host` looks like a path and is another site.
 *
 * @param value - Whatever the theme holds
 * @returns A same-origin path or `https:` URL, or `''` when it is neither
 */
export function pageBackgroundSrc(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') return '';
  const raw = value.trim();
  const base = 'https://same-origin.invalid';
  try {
    if (raw.startsWith('/')) {
      const url = new URL(raw, base);
      return url.origin === base ? url.pathname + url.search : '';
    }
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * Read a theme's page background, with the veil already raised to its floor.
 *
 * @param theme - A merged theme. One saved before this setting existed is fine.
 * @returns What to paint, or null when there is no usable image
 */
export function pageBackground(theme: StorefrontTheme): PageBackground | null {
  return theme.pageBackground ? imageBehind(theme.pageBackground, theme.brand.surface) : null;
}

/** What a merchant chooses for an image behind text, on the page or on one section. */
export type ImageBehindSettings = Omit<ThemePageBackground, 'phoneImage'> & {
  phoneImage?: string;
};

/**
 * Work out an image behind text on any ground: the page, or one section's surface.
 *
 * @param settings - The merchant's choices
 * @param ground - Hex colour the image fades into
 * @returns The image with a veil that keeps text readable, or null when there is nothing to paint
 */
export function imageBehind(settings: ImageBehindSettings, ground: string): PageBackground | null {
  const src = pageBackgroundSrc(settings.image);
  const surface = parseHex(ground);
  if (!src || !surface) return null;

  // The furthest `ensureContrast` can walk an ink: it lightens on a dark page and darkens on a light one.
  const ink = hexToOklch(ground).l < 0.5 ? '#ffffff' : '#000000';
  const floor = Math.min(1, scrimFloor(ink, ground) + VEIL_SLACK);
  const chosen = Number(settings.veil);
  const veil = Math.min(1, Math.max(floor, Number.isFinite(chosen) ? chosen / 100 : 1));

  const thinnest = veil === 1 ? 1 : veil - VEIL_SLACK;
  const over = (pixel: number): string =>
    toHex({
      r: surface.r * thinnest + pixel * (1 - thinnest),
      g: surface.g * thinnest + pixel * (1 - thinnest),
      b: surface.b * thinnest + pixel * (1 - thinnest),
    });

  return {
    src,
    phoneSrc: pageBackgroundSrc(settings.phoneImage),
    fit: settings.fit,
    focus: settings.focus,
    tileSize: settings.tileSize,
    veil,
    floor,
    ink,
    grounds: veil === 1 ? [] : [over(255), over(0)],
  };
}

/**
 * `ensureContrast`, for ink that may sit on the page background image.
 *
 * That function picks lighter or darker from the average ground, which on a mid-tone page can be
 * the direction with no legible end. The ink the veil was chosen for is the way out.
 *
 * @param color - The colour wanted
 * @param grounds - The solid grounds it can also land on
 * @param image - The page background, or null for exactly what `ensureContrast` would return
 * @param target - Contrast ratio to reach
 * @returns A legible colour as close to the one wanted as can be found
 */
export function ensureOverImage(
  color: string,
  grounds: readonly string[],
  image: PageBackground | null,
  target: number = CONTRAST_TEXT,
): string {
  if (!image || image.grounds.length === 0) return ensureContrast(color, grounds, target);
  const all = [...grounds, ...image.grounds];
  const lifted = ensureContrast(color, all, target);
  const reached = worstContrast(lifted, all);
  return reached >= target || reached >= worstContrast(image.ink, all) ? lifted : image.ink;
}
