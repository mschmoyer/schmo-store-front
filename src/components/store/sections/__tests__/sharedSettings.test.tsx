/** The settings every section shares, through the one component that applies them. */
import { render } from '@testing-library/react';

import { SECTION_TYPES, createSection, resolveTheme, type Section } from '@/lib/storefront-theme';

import { SectionList } from '..';
import type { SectionContext } from '../types';

jest.mock('../../../../app/store/_lib/queries', () => ({
  getSectionProducts: async () => [
    { id: 'p1', name: 'Mug', sku: 'MUG-1', slug: 'mug', price: 10, compareAtPrice: null, galleryImages: [], stockQuantity: 3, trackInventory: true },
  ],
  getBlogPosts: async () => [{ id: 'b1', slug: 'post', title: 'A post', excerpt: 'Words', featuredImageUrl: null, publishedAt: null }],
}));
jest.mock('../../product/AddToCartButton', () => ({ AddToCartButton: () => null }));

const ctx = {
  store: { id: 's1', storeSlug: 'shop', storeName: 'A Shop', currency: 'USD', heroImageUrl: null },
  theme: resolveTheme({ surfaces: { one: { background: '#f7f0e0' } } }),
  categories: [{ id: 'c1', name: 'Mugs', slug: 'mugs', productCount: 2 }],
  isPreview: false,
} as unknown as SectionContext;

/** Enough content that every type draws something. */
const CONTENT: Record<string, Record<string, unknown>> = {
  'logo-bar': { logos: [{ name: 'Acme' }] },
  testimonials: { items: [{ quote: 'Good', author: 'Sam', rating: 5 }] },
  faq: { items: [{ question: 'Why?', answer: 'Because.' }] },
  'value-props': { items: [{ icon: 'IconTruck', title: 'Fast', body: 'Very' }], style: 'cards' },
  countdown: { endsAt: '2099-01-01T00:00:00Z' },
  'rich-text': { heading: 'Story', body: 'Words' },
  gallery: { images: [{ image: '/g.jpg', alt: 'A mug' }] },
  video: { videoUrl: 'https://youtu.be/dQw4w9WgXcQ' },
  columns: { items: [{ title: 'One', body: 'Words' }] },
  comparison: { columns: [{ name: 'A' }], rows: [{ label: 'Size', cell1: 'yes' }] },
};

async function page(sections: Section[]): Promise<HTMLElement> {
  return render(<>{await SectionList({ sections, ctx, title: 'A Shop' })}</>).container;
}

const BELOW_HERO = SECTION_TYPES.filter((type) => type !== 'hero');

describe.each(BELOW_HERO)('%s', (type) => {
  const make = (overrides: Record<string, unknown>) =>
    createSection(type, 'x', { ...CONTENT[type], ...overrides });

  it('takes the shared colour, spacing, width and heading settings', async () => {
    const field = type === 'newsletter' || type === 'countdown' ? 'background' : 'tone';
    const root = await page([
      make({ [field]: 'one', spaceTop: 'none', spaceBottom: 'large', bandWidth: 'wide', kicker: 'New in', titleSize: 'large', edge: 'wave' }),
    ]);
    const band = root.querySelector('section')!;
    expect(band.dataset.surface).toBe('one');
    expect(band.dataset.edge).toBe('wave');
    expect([...band.classList]).toEqual(expect.arrayContaining(['topNone', 'bottomLarge', 'surface']));
    expect(band.querySelector('.containerWide')).not.toBeNull();
    expect(band.textContent).toContain('New in');
  });

  it('puts an image behind itself with a veil', async () => {
    const root = await page([make({ bandImageFit: 'cover', bandImage: '/a.jpg', bandVeil: 0 })]);
    const image = root.querySelector<HTMLElement>('section > [aria-hidden]')!;
    expect(Number(image.style.getPropertyValue('--_veil'))).toBeGreaterThan(0.3);
    expect(image.querySelector('img')).not.toBeNull();
  });

  it('can be kept off phones', async () => {
    const root = await page([make({ hideOn: 'phone' })]);
    expect(root.querySelector('[data-section-id]')!.className).toBe('hidePhone');
  });
});

describe('a picture in the margin', () => {
  const make = (type: (typeof SECTION_TYPES)[number], overrides = {}) =>
    createSection(type, 'x', { ...CONTENT[type], sticker: '/leaf.png', ...overrides });

  it.each(SECTION_TYPES)('hangs beside %s, for the eye only', async (type) => {
    const root = await page([make(type, { stickerSide: 'left', stickerSize: 'large' })]);
    const sticker = root.querySelector('section.stickered > img.sticker')!;
    expect(sticker.getAttribute('alt')).toBe('');
    expect(sticker.getAttribute('aria-hidden')).toBe('true');
    expect(sticker.getAttribute('loading')).toBe('lazy');
    expect(sticker.classList).toContain('stickerLeft');
  });

  it('is left out where the content reaches the sides, and for a URL that is not an image', async () => {
    const roots = [
      await page([make('faq', { bandWidth: 'full' })]),
      await page([make('hero', { width: 'full' })]),
      await page([make('faq', { sticker: 'javascript:alert(1)' })]),
    ];
    for (const root of roots) expect(root.querySelector('.sticker, .stickered')).toBeNull();
  });
});

describe('the page heading', () => {
  const headings = (root: HTMLElement): string[] =>
    [...root.querySelectorAll('h1')].map((node) => node.textContent ?? '');

  it('is one h1 with two heroes, one hero or none', async () => {
    const hero = (id: string, overrides = {}) => createSection('hero', id, { heading: `Hero ${id}`, ...overrides });
    expect(headings(await page([hero('a'), hero('b')]))).toEqual(['Hero a']);
    expect(headings(await page([hero('a', { hideOn: 'phone' }), hero('b')]))).toEqual(['Hero b']);
    expect(headings(await page([{ ...hero('a'), enabled: false }]))).toEqual(['A Shop']);
    // Hidden on one device, the hero cannot be the `h1` there, so the shop's name is and the hero is not.
    expect(headings(await page([hero('a', { hideOn: 'phone' })]))).toEqual(['A Shop']);
    expect(headings(await page([]))).toEqual(['A Shop']);
  });
});
