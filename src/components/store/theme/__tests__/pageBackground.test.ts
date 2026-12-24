/**
 * The CSS behind the page background image. It lands in a `<style>` element, so the URL in it is a
 * boundary as much as a feature.
 */

import {
  CONTRAST_TEXT,
  PRESET_IDS,
  deriveTokens,
  pageBackground,
  resolveTheme,
  worstContrast,
  type StorefrontThemeInput,
} from '@/lib/storefront-theme';

import { rendererVars } from '../vars';

const SCOPE = '.storefront[data-store-id="s1"]';
const IMAGE = '/api/media/3f2a9c1e-0000-4000-8000-000000000001';

const css = (pageBackgroundPatch: StorefrontThemeInput['pageBackground'], theme: StorefrontThemeInput = {}) =>
  rendererVars(resolveTheme({ ...theme, pageBackground: pageBackgroundPatch }), SCOPE);

describe('page background CSS', () => {
  it('emits nothing extra without an image', () => {
    for (const preset of PRESET_IDS) {
      const plain = rendererVars(resolveTheme({ preset }), SCOPE);
      expect(plain).not.toMatch(/::before|--stx-band-surface|--stx-brand-ink/);
      expect(css({ image: '', fit: 'tile', veil: 10 }, { preset })).toBe(plain);
      expect(css({ image: 'javascript:alert(1)' }, { preset })).toBe(plain);
    }
  });

  it('does not download an image the page colour would hide', () => {
    const brand = { surface: '#92693d' };
    expect(css({ image: IMAGE, veil: 0 }, { brand })).toBe(css({}, { brand }));
  });

  it('fills the window with a fixed layer, not a fixed background, which iOS ignores', () => {
    const out = css({ image: IMAGE, fit: 'cover', focus: 'left', veil: 80 });
    expect(out).toContain('position: fixed; inset: 0; height: 100lvh;');
    expect(out).toContain('left center / cover no-repeat');
    expect(out).not.toContain('background-attachment');
    expect(out).toContain('--stx-band-surface: transparent');
  });

  it('sends a phone a smaller file than a desktop', () => {
    const widths = [...css({ image: IMAGE }).matchAll(/[?&]w=(\d+)/g)].map((match) => Number(match[1]));
    expect(widths).toEqual([1080, 2048]);
  });

  it('fades the top image out into the page colour', () => {
    const out = css({ image: IMAGE, fit: 'top', veil: 80 }, { brand: { surface: '#fbfaf8' } });
    expect(out).toContain('linear-gradient(rgba(251, 250, 248, 0.8) 45%, rgba(251, 250, 248, 1))');
  });

  it('repeats a pattern at the size chosen', () => {
    const out = css({ image: IMAGE, fit: 'tile', tileSize: 240 });
    expect(out).toContain('center top / 240px auto repeat');
    expect(out).not.toContain('@media (min-width');
  });

  it('steps aside for people who ask for more contrast', () => {
    expect(css({ image: IMAGE })).toMatch(
      /@media \(prefers-contrast: more\), \(forced-colors: active\) \{[^}]*::before \{ display: none; \}/,
    );
  });

  it.each([
    '/a.svg"); } body { display: none } /*',
    '/a.png?x="</style><script>alert(1)</script>',
    '/a.png?x=\\"); background: url(//evil.test',
    'https://cdn.example/a.svg?"\\\n</style>',
    'https://cdn.example/a.jpg#"</style>',
  ])('cannot be broken out of by %j', (image) => {
    const out = css({ image });
    expect(out).not.toContain('<');
    const urls = [...out.matchAll(/url\("([^"]*)"\)/g)].map((match) => match[1]);
    expect(urls).toHaveLength(2);
    for (const url of urls) expect(url).not.toMatch(/[\\\s]/);
    // Every quote in the sheet belongs to a url(), the scope selector or `content`.
    const rest = out.replace(/url\("[^"]*"\)/g, '').split(SCOPE).join('').split('content: ""').join('');
    expect(rest).not.toContain('"');
  });

  it('keeps brand-coloured words and outline buttons readable over any image', () => {
    const theme = resolveTheme({
      brand: { color: '#f4c75c', surface: '#fbfaf8' },
      buttons: { style: 'outline' },
      pageBackground: { image: IMAGE, veil: 0 },
    });
    const out = rendererVars(theme, SCOPE);
    const { grounds } = pageBackground(theme)!;
    for (const name of ['--stx-brand-ink', '--stx-btn-fg']) {
      const ink = new RegExp(`${name}: (#[0-9a-f]{6})`).exec(out)?.[1];
      expect(worstContrast(ink!, [deriveTokens(theme).surface, ...grounds])).toBeGreaterThanOrEqual(CONTRAST_TEXT);
    }
  });
});
