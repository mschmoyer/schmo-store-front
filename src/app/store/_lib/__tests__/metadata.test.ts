/**
 * A shop's `<head>`, against the platform's. Anything the root layout says about RebelShops reaches
 * every merchant's page unless the shop's own metadata answers it.
 */

import { generateLandingPageMeta } from '@/components/seo/LandingPageMeta';
import { resolveTheme } from '@/lib/storefront-theme';

import { shopMetadata } from '../metadata';
import type { StoreRecord } from '../types';

const STORE = {
  id: '1',
  storeName: 'Fernwood Goods',
  storeSlug: 'artisan-craft',
  storeDescription: 'Pots and pans.',
  metaTitle: null,
  metaDescription: null,
  logoUrl: null,
} as unknown as StoreRecord;

it('answers everything the platform says about itself', () => {
  const shop = shopMetadata(STORE, resolveTheme({})) as Record<string, unknown>;
  for (const field of Object.keys(generateLandingPageMeta())) {
    // The same for both: index this page.
    if (field === 'robots') continue;
    expect(Object.keys(shop)).toContain(field);
  }
  expect(JSON.stringify(shop)).not.toMatch(/RebelShops|og-image/);
  expect(shop.icons).toBeDefined();
});

it('prefers the title from the editor, then the older search title, then the name', () => {
  const title = (theme: object, store = STORE) => shopMetadata(store, resolveTheme(theme)).title;
  expect(title({ identity: { title: 'Pots, thrown by hand' } }, { ...STORE, metaTitle: 'Old' })).toEqual({
    default: 'Pots, thrown by hand',
    template: '%s · Fernwood Goods',
  });
  expect(title({}, { ...STORE, metaTitle: 'Old' })).toMatchObject({ default: 'Old' });
  expect(title({})).toMatchObject({ default: 'Fernwood Goods' });
});
