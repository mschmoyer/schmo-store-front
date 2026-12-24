/**
 * @jest-environment node
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

import { FONT_IDS } from '@/lib/storefront-theme';

import { headlineSize, pictureSlots } from '../card';
import { cardFonts } from '../fonts';
import { loadCardImage } from '../images';
import { DEFAULT_SOCIAL_PREVIEW, parseSocialPreviewSettings } from '../settings';

const BOX = { width: 100, height: 100, fit: 'cover' } as const;

describe('picture slots', () => {
  it.each([1, 2, 3])('gives each of %i pictures a place that does not overlap another', (count) => {
    const slots = pictureSlots('products', count);
    expect(slots).toHaveLength(count);
    slots.forEach((a, i) =>
      slots.slice(i + 1).forEach((b) => {
        const apart =
          a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top;
        expect(apart).toBe(true);
      }),
    );
  });

  it('never crops a square picture to a sliver', () => {
    for (const count of [1, 2, 3]) {
      for (const { width, height } of pictureSlots('products', count)) {
        expect(Math.min(width, height) / Math.max(width, height)).toBeGreaterThan(0.6);
      }
    }
  });
});

describe('headline size', () => {
  it('shrinks for longer names and never breaks a word it can avoid breaking', () => {
    const size = (text: string) => headlineSize(text, 440, 320, 0.59);
    expect(size('Schmo Store')).toBeGreaterThan(size('Home Team Mascot Sticker Sheet'));
    expect(size('Schallplatten') * 0.59 * 13).toBeLessThanOrEqual(440);
    expect(size('W'.repeat(200))).toBe(40);
  });
});

it.each([...FONT_IDS])('has both files of %s, so a new storefront font cannot break cards', async (id) => {
  for (const subset of ['latin', 'latin-ext']) {
    expect(existsSync(path.join(process.cwd(), `src/lib/social-preview/fonts/${id}-${subset}.woff`))).toBe(true);
  }
  await expect(cardFonts(id)).resolves.toHaveLength(4);
});

describe('pictures', () => {
  const fetchSpy = jest.fn<typeof fetch>();
  const realFetch = global.fetch;
  beforeEach(() => {
    global.fetch = fetchSpy;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    global.fetch = realFetch;
    fetchSpy.mockReset();
    jest.restoreAllMocks();
  });

  it.each([
    '/store/schmo-store/social-image',
    '/store/x/a.png',
    '/demo/../store/x/a.png',
    '/api/admin/x.png',
    '/_next/image?url=/a.png',
    '//elsewhere.example/a.png',
    '/\\elsewhere.example/a.png',
    '/demo/page',
  ])('does not request %s, which is not a static picture', async (ref) => {
    await expect(loadCardImage(ref, BOX)).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('draws the card without a picture that fails', async () => {
    fetchSpy.mockResolvedValue(new Response('not a picture'));
    await expect(loadCardImage('/demo/a.png', BOX)).resolves.toBeNull();
    fetchSpy.mockRejectedValue(new Error('timeout'));
    await expect(loadCardImage('/demo/a.png', BOX)).resolves.toBeNull();
  });
});

it('keeps the good settings when one is bad', () => {
  const stored = JSON.stringify({ layout: 'poster', ground: 'plaid', image: 'javascript:alert(1)', headline: 'Hi' });
  expect(parseSocialPreviewSettings(stored)).toEqual({ ...DEFAULT_SOCIAL_PREVIEW, layout: 'poster', headline: 'Hi' });
  expect(parseSocialPreviewSettings('{nope')).toEqual(DEFAULT_SOCIAL_PREVIEW);
  expect(parseSocialPreviewSettings(null)).toEqual(DEFAULT_SOCIAL_PREVIEW);
});
