import { DEFAULT_SOCIAL_PREVIEW, SOCIAL_CARD, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import {
  artworkWarnings,
  cardRequest,
  hiddenErrors,
  sameSettings,
  shareText,
  visibleSettings,
} from '../logic';

const settings = (over: Partial<SocialPreviewSettings> = {}): SocialPreviewSettings => ({
  ...DEFAULT_SOCIAL_PREVIEW,
  ...over,
});

describe('sameSettings', () => {
  it('ignores what saving would throw away: outer spaces and key order', () => {
    const reordered = Object.fromEntries(
      Object.entries(settings({ headline: 'Tools ' })).reverse(),
    ) as SocialPreviewSettings;
    expect(sameSettings(reordered, settings({ headline: 'Tools' }))).toBe(true);
  });

  it('notices a changed field and a changed product order', () => {
    expect(sameSettings(settings(), settings({ ground: 'brand' }))).toBe(false);
    expect(
      sameSettings(settings({ productIds: ['a', 'b'] }), settings({ productIds: ['b', 'a'] })),
    ).toBe(false);
  });
});

describe('cardRequest', () => {
  it('stays the same when only the words beside the card change', () => {
    expect(cardRequest(settings({ shareTitle: 'New', shareDescription: 'Words' }))).toBe(
      cardRequest(settings()),
    );
  });

  it('is the whole of the settings', () => {
    expect(JSON.parse(cardRequest(settings({ headline: 'Tools' })) ?? '')).toEqual(
      settings({ headline: 'Tools' }),
    );
  });

  it('is not made for artwork that is not there yet', () => {
    expect(cardRequest(settings({ source: 'uploaded' }))).toBeNull();
    expect(cardRequest(settings({ source: 'uploaded', uploadedImage: '/a.png' }))).not.toBeNull();
  });
});

describe('visibleSettings', () => {
  const shown = (over: Partial<SocialPreviewSettings>) => visibleSettings(settings(over));

  it('asks only for the picture until there is artwork to place', () => {
    const visible = shown({ source: 'uploaded' });
    expect(visible.has('uploadedImage')).toBe(true);
    expect(visible.has('uploadedFit')).toBe(false);
    expect(visible.has('imageFocus')).toBe(false);
    expect(visible.has('headline')).toBe(false);
  });

  it('offers the part to keep when artwork is cropped, and the colour behind it when it is not', () => {
    const artwork = { source: 'uploaded', uploadedImage: '/a.png' } as const;
    const cropped = shown({ ...artwork, uploadedFit: 'cover' });
    const whole = shown({ ...artwork, uploadedFit: 'contain' });
    expect([cropped.has('imageFocus'), cropped.has('ground')]).toEqual([true, false]);
    expect([whole.has('imageFocus'), whole.has('ground')]).toEqual([false, true]);
  });

  it.each([
    ['auto', false, false],
    ['photo', true, false],
    ['products', false, true],
    ['poster', false, false],
  ] as const)('%s: picture %s, products %s', (layout, picture, products) => {
    const visible = shown({ layout });
    expect(visible.has('image')).toBe(picture);
    expect(visible.has('imageFocus')).toBe(picture);
    expect(visible.has('productIds')).toBe(products);
    expect(visible.has('headline') && visible.has('logo') && visible.has('ground')).toBe(true);
  });

  it('always offers the words beside the card', () => {
    for (const source of ['generated', 'uploaded'] as const) {
      expect(shown({ source }).has('shareTitle')).toBe(true);
    }
  });
});

describe('hiddenErrors', () => {
  it('returns only the messages whose field is not on screen', () => {
    const errors = { headline: 'Too long.', productIds: 'That product is gone.', tagline: undefined };
    expect(hiddenErrors(settings({ layout: 'poster' }), errors)).toEqual(['That product is gone.']);
    expect(hiddenErrors(settings({ layout: 'products' }), errors)).toEqual([]);
  });
});

describe('artworkWarnings', () => {
  it.each([
    { width: SOCIAL_CARD.width, height: SOCIAL_CARD.height },
    { width: 2400, height: 1260 },
    { width: 1920, height: 1080 },
  ])('says nothing about $width × $height', (size) => {
    expect(artworkWarnings(size, 'cover')).toEqual([]);
  });

  it('gives the width of a small picture', () => {
    expect(artworkWarnings({ width: 600, height: 315 }, 'cover')).toEqual([
      expect.stringContaining('600 px wide'),
    ]);
  });

  it.each([
    [{ width: 1500, height: 1500 }, 'cover', 'top and bottom will be cut off'],
    [{ width: 1500, height: 1500 }, 'contain', 'empty space at the sides'],
    [{ width: 3000, height: 1000 }, 'cover', 'sides will be cut off'],
    [{ width: 3000, height: 1000 }, 'contain', 'empty space above and below'],
  ] as const)('says what happens to %o with %s', (size, fit, expected) => {
    expect(artworkWarnings(size, fit)).toEqual([expect.stringContaining(expected)]);
  });

  it('can say both', () => {
    expect(artworkWarnings({ width: 400, height: 400 }, 'cover')).toHaveLength(2);
  });
});

describe('shareText', () => {
  const store = { name: 'Schmo', slug: 'schmo', url: 'https://www.rebelshops.com/store/schmo', isPublic: true };
  const defaults = {
    headline: null, tagline: null, image: null, logo: null,
    shareTitle: 'Schmo Tools', shareDescription: 'Hand tools.',
  };

  it('uses the store’s own words for empty settings', () => {
    expect(shareText(settings({ shareTitle: '  ' }), defaults, store)).toEqual({
      title: 'Schmo Tools',
      description: 'Hand tools.',
      domain: 'rebelshops.com',
    });
  });

  it('prefers what the merchant wrote, and falls back to the store’s name', () => {
    expect(shareText(settings({ shareTitle: 'Mine' }), defaults, store).title).toBe('Mine');
    expect(shareText(settings(), { ...defaults, shareTitle: null }, store).title).toBe('Schmo');
  });
});
