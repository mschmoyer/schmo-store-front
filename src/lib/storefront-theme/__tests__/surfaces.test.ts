/** Every ink on every ground reads, whatever colours a merchant picks. */
import {
  CONTRAST_TEXT,
  CONTRAST_UI,
  PRESET_IDS,
  SURFACE_IDS,
  auditContrast,
  cardHasOwnInk,
  contrastRatio,
  deriveTokens,
  imageBehind,
  resolveTheme,
  storefrontThemeInputSchema,
  surfaceTokens,
  usableGround,
  worstContrast,
  type StorefrontThemeInput,
  type SurfaceTokens,
} from '..';

const NAVY_PAGE_PAPER_CARDS: StorefrontThemeInput = {
  brand: { color: '#f4d35e', surface: '#0b2c63', surfaceRaised: '#f7f0e0', text: '#f7f0e0', textMuted: '#b9c8e6', scheme: 'dark' },
};

/** Every ink a shopper reads words in, against both shades of its ground. */
function worstInk(tokens: SurfaceTokens, extra: string[] = []): number {
  const grounds = [tokens.surface, tokens.surfaceSunken, ...extra];
  const { text, textMuted, brandInk, noteInk = brandInk, success, warning, danger } = tokens;
  return Math.min(
    ...[text, textMuted, brandInk, noteInk, success, warning, danger].map((ink) => worstContrast(ink, grounds)),
    contrastRatio(tokens.onBrand, tokens.brand),
    // Only ever drawn at 24px and up, where 3:1 is the requirement.
    worstContrast(tokens.noteInkLarge, grounds) >= CONTRAST_UI ? 21 : 0,
  );
}

describe('a card with its own ink', () => {
  it('lets a light card sit on a dark page, and the reverse', () => {
    const reverse: StorefrontThemeInput = {
      brand: { color: '#1b5fbf', surface: '#fbfaf8', surfaceRaised: '#101a2c', text: '#101a2c', textMuted: '#4a5468' },
    };
    for (const input of [NAVY_PAGE_PAPER_CARDS, reverse]) {
      const theme = resolveTheme(input);
      expect(cardHasOwnInk(theme)).toBe(true);
      expect(auditContrast(theme).filter((row) => !row.passes)).toEqual([]);
      expect(worstInk(surfaceTokens(theme, 'card')!)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
      expect(worstInk(surfaceTokens(theme, 'page')!)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
    }
  });

  it('writes on paper in the page colour, not in black', () => {
    expect(surfaceTokens(resolveTheme(NAVY_PAGE_PAPER_CARDS), 'card')!.text).toBe('#0b2c63');
  });

  it('is not used by the presets live shops were built on, so their cards keep the page inks', () => {
    for (const preset of ['studio', 'voltage', 'bloom', 'depot', 'marquee', 'fresh']) {
      const theme = resolveTheme({ preset });
      expect(cardHasOwnInk(theme)).toBe(false);
      expect(surfaceTokens(theme, 'card')).toEqual(deriveTokens(theme));
    }
  });
});

describe('every surface', () => {
  const HUES = [0, 40, 80, 140, 200, 260, 320];
  const hex = (h: number, l: number): string => {
    const f = (n: number): string => {
      const k = (n + h / 30) % 12;
      const v = l - 0.6 * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(255 * v).toString(16).padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  };

  it('reads at 4.5:1 for a sweep of grounds, inks and accents nobody checked', () => {
    let checked = 0;
    for (const preset of PRESET_IDS) {
      for (const h of HUES) {
        for (const l of [0.08, 0.3, 0.5, 0.7, 0.95]) {
          const theme = resolveTheme({
            preset,
            surfaces: {
              card: { text: hex(h, l), accent: hex(h + 90, 0.5), note: hex(h, 0.5) },
              one: { background: hex(h, l), text: hex(h, l), accent: hex(h, l) },
              two: { background: hex(h + 180, l) },
            },
          });
          for (const id of SURFACE_IDS) {
            const tokens = surfaceTokens(theme, id)!;
            expect(worstInk(tokens)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(800);
  });

  it('stays readable over any image behind a section', () => {
    const theme = resolveTheme({ ...NAVY_PAGE_PAPER_CARDS, surfaces: { one: { background: '#f7f0e0' } } });
    for (const id of ['page', 'one'] as const) {
      const image = imageBehind(
        { image: '/a.jpg', fit: 'cover', focus: 'center', tileSize: 320, veil: 0 },
        surfaceTokens(theme, id)!.surface,
      )!;
      const { text, textMuted, brandInk } = surfaceTokens(theme, id, image)!;
      for (const ink of [text, textMuted, brandInk]) {
        expect(worstContrast(ink, image.grounds)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
      }
    }
  });

  it('falls back to one that exists until the merchant picks its colour', () => {
    expect(usableGround(resolveTheme({}), 'one', 'card')).toBe('card');
    expect(usableGround(resolveTheme({ surfaces: { one: { background: '#102030' } } }), 'one', 'card')).toBe('one');
  });
});

it('accepts the new settings from the editor and refuses ones that do not exist', () => {
  const theme = {
    surfaces: { card: { text: '#102030', note: '#1f5fbf' }, one: { background: '#f7f0e0', accent: '#d8412f' } },
    cards: { surface: 'one', style: 'paper', decoration: 'tape', tilt: 'slight' },
    typography: { labelFont: 'ibm-plex-mono', labelCase: 'uppercase', accentFont: 'caveat' },
    productCard: { showSummary: true, summaryStyle: 'accent', showSku: true, showTag: true, showStock: false, nameSize: 'large', imageRatio: 'wide', badgeStyle: 'stamp', imageFrame: 'line' },
    header: { surface: 'one' },
    footer: { surface: 'brand' },
    shape: { rules: 'dashed' },
  };
  expect(storefrontThemeInputSchema.parse(theme)).toEqual(theme);
  expect(storefrontThemeInputSchema.safeParse({ cards: { style: 'glass' } }).success).toBe(false);
  expect(storefrontThemeInputSchema.safeParse({ surfaces: { three: {} } }).success).toBe(false);
});
