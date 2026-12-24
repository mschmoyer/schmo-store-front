/**
 * @jest-environment node
 */

import type { StoreRecord } from '@/app/store/_lib/types';
import { contrastRatio, PRESET_LIST, resolveTheme, type Section } from '@/lib/storefront-theme';

import {
  cardVersion,
  itemCardContent,
  shareDefaults,
  shareLine,
  storeCardContent,
  storeShareText,
  type ShareContext,
} from '../content';
import { DEFAULT_SOCIAL_PREVIEW, type SocialPreviewSettings } from '../settings';

const STORE: StoreRecord = {
  id: 's1',
  storeName: 'Schmo Store',
  storeSlug: 'schmo-store',
  storeDescription: null,
  heroTitle: null,
  heroDescription: null,
  heroImageUrl: null,
  themeName: null,
  logoUrl: null,
  currency: 'USD',
  isActive: true,
  isPublic: true,
  metaTitle: null,
  metaDescription: null,
};
const PRODUCTS = ['a', 'b', 'c'].map((id) => ({ id, name: id, imageUrl: `/demo/${id}.png` }));

const hero = (settings: Record<string, unknown>, enabled = true): Section[] => [
  { id: 'h', type: 'hero', enabled, settings },
];

function context(
  overrides: Omit<Partial<ShareContext>, 'store' | 'settings'> & {
    store?: Partial<StoreRecord>;
    settings?: Partial<SocialPreviewSettings>;
  } = {},
): ShareContext {
  return {
    theme: resolveTheme({}),
    sections: [],
    products: [],
    ...overrides,
    store: { ...STORE, ...overrides.store },
    settings: { ...DEFAULT_SOCIAL_PREVIEW, ...overrides.settings },
  };
}

describe('choosing a layout', () => {
  const photo = { heroImageUrl: '/demo/hero.png' };

  it.each([
    ['products once there are two', photo, 3, 'products'],
    ['the photograph over a single product', photo, 1, 'photo'],
    ['a single product when there is no photograph', {}, 1, 'products'],
    ['type alone when there is nothing to show', {}, 0, 'poster'],
  ])('shows %s', (_name, store, count, layout) => {
    const content = storeCardContent(context({ store, products: PRODUCTS.slice(0, count) }));
    expect(content.layout).toBe(layout);
  });

  it('uses the chosen photograph for the photo layout alone', () => {
    const images = (layout: SocialPreviewSettings['layout']) =>
      storeCardContent(context({ store: photo, settings: { layout, image: '/demo/mine.png' } })).images;
    expect(images('photo')).toEqual(['/demo/mine.png']);
    expect(images('auto')).toEqual(['/demo/hero.png']);
  });

  it('falls back when the chosen layout has nothing to show', () => {
    expect(storeCardContent(context({ settings: { layout: 'products' } })).layout).toBe('poster');
    expect(storeCardContent(context({ settings: { layout: 'photo' }, products: PRODUCTS })).layout).toBe('products');
  });
});

describe('the words', () => {
  it.each(PRESET_LIST.map((preset) => [preset.id, preset] as const))(
    'never puts the starter copy of %s on a card, whichever preset the store uses now',
    (_id, preset) => {
      const settings = preset.sections.find((section) => section.type === 'hero')?.settings ?? {};
      const defaults = shareDefaults(context({ sections: hero(settings) }));
      expect(defaults.tagline).toBe('');
      expect(defaults.shareDescription).toBe('Shop Schmo Store.');
    },
  );

  it('uses what the merchant wrote, hero section first', () => {
    const store = { heroTitle: 'From settings', storeDescription: 'About us' };
    expect(shareDefaults(context({ store })).tagline).toBe('From settings');
    expect(shareDefaults(context({ store, sections: hero({ heading: 'From the page' }) })).tagline).toBe('From the page');
    expect(shareDefaults(context({ store, sections: hero({ heading: 'Hidden' }, false) })).tagline).toBe('From settings');
  });

  it('leaves out the samples we used to ship', () => {
    const sections = hero({ heading: 'Built to last. Priced to move.', subheading: 'Ours now' });
    expect(shareDefaults(context({ sections })).tagline).toBe('Ours now');
  });

  it("takes the theme's logo and title over the store's older ones", () => {
    const store = { logoUrl: '/old.png', metaTitle: 'Old title' };
    const theme = resolveTheme({ identity: { logo: '/new.png', title: 'New title' } });
    expect(shareDefaults(context({ store, theme }))).toMatchObject({ logo: '/new.png', shareTitle: 'New title' });
    expect(itemCardContent(context({ store, theme }), { name: 'Tee', summary: null, imageUrl: null }).logo).toBe('/new.png');
    expect(shareDefaults(context({ store }))).toMatchObject({ logo: '/old.png', shareTitle: 'Old title' });
  });

  it('leaves out prompts nobody has filled in', () => {
    expect(shareLine('Coffee  [say what you sell]\n roasted', 80)).toBe('Coffee roasted');
    expect(shareLine('[One line on why]', 80)).toBe('');
  });

  it('cuts at a word, within the limit', () => {
    const cut = shareLine('Small batch ceramics, candles and textiles', 30);
    expect(cut).toBe('Small batch ceramics, candles…');
    expect(cut.length).toBeLessThanOrEqual(30);
  });

  it('prefers the share text to the search text', () => {
    const store = { metaTitle: 'Search title', metaDescription: 'Search text' };
    expect(storeShareText(context({ store }))).toEqual({ title: 'Search title', description: 'Search text' });
    expect(storeShareText(context({ store, settings: { shareTitle: 'Mine' } })).title).toBe('Mine');
  });
});

it.each(['surface', 'brand'] as const)('keeps text readable on the %s colour in every preset', (ground) => {
  for (const preset of PRESET_LIST) {
    const theme = resolveTheme(preset.theme);
    const { palette } = storeCardContent(context({ theme, settings: { ground } }));
    expect(contrastRatio(palette.text, palette.ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(palette.muted, palette.ground)).toBeGreaterThanOrEqual(4.5);
  }
});

it('gives a product its own picture and the store its name', () => {
  const item = { name: 'Mug', summary: 'A mug.', imageUrl: '/demo/mug.png' };
  const content = itemCardContent(context({ products: PRODUCTS }), item);
  expect(content).toMatchObject({ eyebrow: 'Schmo Store', headline: 'Mug', images: ['/demo/mug.png'] });
  expect(itemCardContent(context(), { ...item, imageUrl: null }).layout).toBe('poster');
});

it("does not put a store's own artwork on its products", () => {
  const settings = { source: 'uploaded', uploadedImage: '/api/media/x' } as const;
  expect(storeCardContent(context({ settings })).artwork).toBe('/api/media/x');
  expect(itemCardContent(context({ settings }), { name: 'Mug', summary: '', imageUrl: null }).artwork).toBeNull();
});

it('changes the address when the card changes, and only then', () => {
  const version = (options?: Parameters<typeof context>[0]) => cardVersion(storeCardContent(context(options)));
  expect(version()).toBe(version());
  expect(version()).not.toBe(version({ store: { storeName: 'Other' } }));
  expect(version()).not.toBe(version({ settings: { ground: 'brand' } }));
  expect(version()).toBe(version({ store: { currency: 'EUR' } }));
});
