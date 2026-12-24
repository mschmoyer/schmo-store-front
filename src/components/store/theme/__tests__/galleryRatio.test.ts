import { resolveTheme } from '@/lib/storefront-theme';

import { rendererVars } from '../vars';

const css = (theme: Parameters<typeof resolveTheme>[0]) => rendererVars(resolveTheme(theme), '.storefront');

it('widens the product page gallery for wide photos, and for nothing that came before them', () => {
  expect(css({ productCard: { imageRatio: 'wide' } })).toContain('--stx-gallery-ratio: var(--st-ratio-product)');
  for (const imageRatio of ['square', 'portrait', 'landscape'] as const) {
    expect(css({ productCard: { imageRatio } })).not.toContain('--stx-gallery-ratio');
  }
});
