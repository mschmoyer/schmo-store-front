/**
 * Which page a request renders: prompts are for the merchant, never for a shopper.
 */

jest.mock('../../../../lib/storefront-theme/db', () => ({ getThemeForRender: jest.fn() }));

import { getThemeForRender } from '@/lib/storefront-theme/db';
import {
  createSection,
  mintPreviewToken,
  presetSections,
  resolveTheme,
  shopperSections,
  type Section,
} from '@/lib/storefront-theme';

import { getStorefrontTheme } from '../theme';
import type { StoreRecord } from '../types';

const stored = getThemeForRender as unknown as {
  mockResolvedValue: (value: unknown) => void;
  mockRejectedValue: (error: Error) => void;
};
const shop = { id: 'store-1', themeName: 'crimson' } as StoreRecord;
const row = (sections: Section[]) => ({ theme: resolveTheme({ preset: 'studio' }), navigation: {}, sections });

beforeAll(() => {
  process.env.JWT_SECRET ??= 'a-secret-only-this-test-uses-0123456789';
});

it('shows shoppers a page without prompts when a shop never saved one', async () => {
  stored.mockResolvedValue(null);
  const { sections, source } = await getStorefrontTheme(shop);
  expect(source).toBe('legacy');
  expect(sections).toEqual(shopperSections(presetSections('marquee')));
  expect(sections).not.toEqual(presetSections('marquee'));
});

it('does the same for a page that sign-up saved and nobody edited', async () => {
  stored.mockResolvedValue(row(presetSections('studio')));
  expect((await getStorefrontTheme(shop)).sections).toEqual(shopperSections(presetSections('studio')));
});

it('shows them to the merchant, in the preview', async () => {
  stored.mockResolvedValue(row(presetSections('studio')));
  const token = await mintPreviewToken(shop.id);
  const { sections, isPreview } = await getStorefrontTheme(shop, token);
  expect(isPreview).toBe(true);
  expect(sections).toEqual(presetSections('studio'));
});

it('shows neither of them a sample we no longer ship', async () => {
  const old = createSection('rich-text', '1', {
    heading: 'A note from the bench',
    body: 'We keep the workshop small on purpose. One kiln, two benches, and a rule that nothing leaves until it would be good enough for our own table.',
  });
  const own = createSection('rich-text', '2', { heading: 'About', body: 'We mend clocks.' });
  stored.mockResolvedValue(row([old, own]));
  expect((await getStorefrontTheme(shop)).sections).toEqual([own]);
  expect((await getStorefrontTheme(shop, await mintPreviewToken(shop.id))).sections).toEqual([own]);
});
