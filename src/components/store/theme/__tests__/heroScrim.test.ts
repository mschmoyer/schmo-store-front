/**
 * Text over a hero photograph, for any brand colour and any photograph.
 */

import {
  CONTRAST_TEXT,
  contrastRatio,
  oklchToHex,
  parseHex,
  resolveTheme,
  scrimFloor,
  toHex,
} from '@/lib/storefront-theme';

import { rendererVars } from '../vars';

/** Read one custom property out of the emitted block. */
function read(css: string, name: string): string {
  const match = css.match(new RegExp(`${name}: ([^;]+);`));
  if (!match) throw new Error(`${name} was not emitted`);
  return match[1];
}

/** What a browser paints for a scrim at `alpha` over a flat grey pixel. */
function composite(scrim: string, alpha: number, pixel: number): string {
  const { r, g, b } = parseHex(scrim)!;
  const over = (channel: number): number => channel * alpha + pixel * (1 - alpha);
  return toHex({ r: over(r), g: over(g), b: over(b) });
}

/** Pale, dark, neon, mid-grey, then the whole hue circle at three depths. */
const BRANDS = [
  '#ffffff', '#000000', '#ffd400', '#c6f432', '#767676', '#1d4ed8', '#ff2d87',
  ...Array.from({ length: 12 }, (_, i) => i * 30).flatMap((h) =>
    [0.4, 0.6, 0.8].map((l) => oklchToHex({ l, c: 0.15, h })),
  ),
];

describe('the hero scrim', () => {
  it.each(BRANDS)('keeps text at AA over any photograph with brand %s', (color) => {
    for (const scheme of ['light', 'dark'] as const) {
      const dark = { surface: '#101214', surfaceRaised: '#1a1d21', text: '#f3f4f6' };
      const css = rendererVars(
        resolveTheme({ brand: { color, scheme, ...(scheme === 'dark' ? dark : {}) } }),
        '.s',
      );
      for (const [ground, prefix] of [
        ['--stx-hero-tint', '--stx-hero-tint'],
        ['--stx-hero-scrim', '--stx-hero-scrim'],
      ]) {
        const raw = read(css, ground);
        const rgb = raw.match(/\d+/g);
        const scrim = raw.startsWith('#')
          ? raw
          : toHex({ r: Number(rgb![0]), g: Number(rgb![1]), b: Number(rgb![2]) });
        const ink = read(css, `${prefix}-ink`);
        const floor = Number(read(css, `${prefix}-floor`));
        expect(floor).toBeLessThanOrEqual(0.75);
        // From the floor up, over the two extremes and the middle.
        for (const alpha of [floor, (floor + 1) / 2, 1]) {
          for (const pixel of [0, 128, 255]) {
            const ground = composite(scrim, alpha, pixel);
            expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
          }
        }
      }
    }
  });
});

describe('scrimFloor', () => {
  it('asks for no scrim it does not need and gives up honestly', () => {
    expect(scrimFloor('#ffffff', '#000000')).toBeLessThan(0.6);
    expect(scrimFloor('#ffffff', '#ffffff')).toBe(1);
    expect(scrimFloor('nonsense', '#000000')).toBe(1);
  });
});
