/**
 * The page background image: what may be loaded, and that text survives whatever it is.
 */

import { CONTRAST_TEXT, CONTRAST_UI, contrastRatio, worstContrast } from '../color';
import { BASE_THEME } from '../defaults';
import { pageBackground, pageBackgroundSrc } from '../page-background';
import { PRESET_IDS } from '../presets';
import { deriveTokens, resolveTheme } from '../resolve';
import { saveDraftBodySchema, type StorefrontThemeInput } from '../types';

const IMAGE = '/api/media/3f2a9c1e-0000-4000-8000-000000000001';

/** A theme with the image on and as little page colour over it as the engine allows. */
const withImage = (theme: StorefrontThemeInput = {}): StorefrontThemeInput => ({
  ...theme,
  pageBackground: { image: IMAGE, veil: 0, ...theme.pageBackground },
});

describe('pageBackgroundSrc', () => {
  it('accepts this site and https', () => {
    expect(pageBackgroundSrc(IMAGE)).toBe(IMAGE);
    expect(pageBackgroundSrc(' /a.png?v=2 ')).toBe('/a.png?v=2');
    expect(pageBackgroundSrc('https://cdn.example/a b.jpg')).toBe('https://cdn.example/a%20b.jpg');
  });

  it.each([
    '//evil.test/x.png',
    '/\\evil.test/x.png',
    'http://cdn.example/x.png',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'blob:https://a/b',
    'https://',
    'photo.jpg',
    '',
    null,
    42,
    { url: IMAGE },
  ])('refuses %p', (value) => {
    expect(pageBackgroundSrc(value)).toBe('');
  });
});

describe('pageBackground', () => {
  it('is off for every preset, and for a theme saved before it existed', () => {
    expect(pageBackground(resolveTheme({}))).toBeNull();
    for (const preset of PRESET_IDS) expect(pageBackground(resolveTheme({ preset }))).toBeNull();
    expect(pageBackground({ ...BASE_THEME, pageBackground: undefined })).toBeNull();
    expect(resolveTheme({ pageBackground: null } as never).brand).toBeDefined();
  });

  it('changes no colour while it is off, whatever its other settings say', () => {
    const off = resolveTheme({ pageBackground: { image: '//evil.test/x.png', fit: 'tile', veil: 0 } });
    expect(deriveTokens(off)).toEqual(deriveTokens(resolveTheme({})));
  });

  it("keeps the merchant's fade when it is enough, and raises it when it is not", () => {
    const calm = pageBackground(resolveTheme(withImage({ pageBackground: { veil: 90 } })));
    expect(calm?.veil).toBe(0.9);

    const bare = pageBackground(resolveTheme(withImage()));
    expect(bare?.veil).toBe(bare?.floor);
    expect(bare?.floor).toBeGreaterThan(0.4);
    // Otherwise the setting would be pointless: some of the picture has to be left.
    expect(bare?.floor).toBeLessThan(0.7);
  });
});

describe('inks over an image', () => {
  const PAGES: StorefrontThemeInput[] = [
    ...PRESET_IDS.map((preset) => ({ preset })),
    { brand: { surface: '#0c1f33', surfaceRaised: '#15304c', text: '#eef4fb', textMuted: '#93a7bd', scheme: 'dark' } },
    { brand: { surface: '#cfe3da', surfaceRaised: '#f4faf7', text: '#4a5a54', textMuted: '#7a8a84' } },
    { brand: { success: '#7be0b0', warning: '#ffd27a', danger: '#ff9a8a', border: '#f2f2f2' } },
  ];

  it.each(PAGES)('clear AA over the lightest and darkest pixel: %j', (page) => {
    const theme = resolveTheme(withImage(page));
    const tokens = deriveTokens(theme);
    const { grounds } = pageBackground(theme)!;

    for (const ink of ['text', 'textMuted', 'success', 'warning', 'danger'] as const) {
      expect(worstContrast(tokens[ink], [tokens.surface, ...grounds])).toBeGreaterThanOrEqual(CONTRAST_TEXT);
    }
    expect(worstContrast(tokens.borderStrong, grounds)).toBeGreaterThanOrEqual(CONTRAST_UI);
    // Cards stay solid, so their text still has to work there too.
    expect(contrastRatio(tokens.text, tokens.surfaceRaised)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
  });
});

describe('a mid-tone page colour', () => {
  // `ensureContrast` walks these towards black, where nothing on this page is legible.
  it('still finds readable status colours', () => {
    for (const surface of ['#3d5fa4', '#6f29db']) {
      const theme = resolveTheme({ brand: { surface, success: '#1f4d2e' }, pageBackground: { image: IMAGE, veil: 0 } });
      const { grounds } = pageBackground(theme)!;
      expect(grounds).toHaveLength(2);
      expect(worstContrast(deriveTokens(theme).success, grounds)).toBeGreaterThanOrEqual(CONTRAST_TEXT);
    }
  });

  it('leaves the shop alone when the image could not show at all', () => {
    const brand = { surface: '#92693d', success: '#1f4d2e' };
    const theme = resolveTheme({ brand, pageBackground: { image: IMAGE, veil: 0 } });
    expect(pageBackground(theme)).toMatchObject({ veil: 1, grounds: [] });
    expect(deriveTokens(theme)).toEqual(deriveTokens(resolveTheme({ brand })));
  });
});

describe('the saved shape', () => {
  const parse = (pageBackgroundPatch: unknown) =>
    saveDraftBodySchema.safeParse({ theme: { pageBackground: pageBackgroundPatch } }).success;

  it('accepts a full or partial patch, and a URL still being typed', () => {
    expect(parse({ image: IMAGE, fit: 'tile', focus: 'left', tileSize: 400, veil: 60 })).toBe(true);
    expect(parse({ image: 'https://exa' })).toBe(true);
  });

  it.each([{ fit: 'stretch' }, { veil: 101 }, { tileSize: 1 }, { image: 'x'.repeat(2049) }, { blur: 4 }])(
    'refuses %p',
    (patch) => {
      expect(parse(patch)).toBe(false);
    },
  );
});
