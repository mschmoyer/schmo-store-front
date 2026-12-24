/**
 * Which saved theme edits make the preview ask the server for new markup.
 */

import type { StorefrontThemeInput } from '@/lib/storefront-theme';

import { serverRendered } from '../state/serverRendered';

const key = (theme: StorefrontThemeInput) => JSON.stringify(serverRendered(theme));

it.each<[string, StorefrontThemeInput]>([
  ['a card style', { cards: { style: 'paper' } }],
  ['a product card detail', { productCard: { showSku: true } }],
  ['a logo', { identity: { logo: '/api/media/00000000-0000-4000-8000-000000000000' } }],
  ['the header colour', { header: { surface: 'card' } }],
  ['a surface being set up', { surfaces: { one: { background: '#f6efdf' } } }],
])('renders again for %s', (_, theme) => {
  expect(key(theme)).not.toBe(key({}));
});

it('leaves colours to the repaint, so dragging a picker never reloads anything', () => {
  expect(key({ brand: { color: '#123456' } })).toBe(key({}));
  expect(key({ surfaces: { one: { background: '#f6efdf' } } })).toBe(
    key({ surfaces: { one: { background: '#fffbea', text: '#222222' } } }),
  );
});

it('leaves the tab title and icons to the editor, since the preview cannot show them', () => {
  expect(key({ identity: { title: 'Lamps', icon: '/a.png', appIcon: '/b.png' } })).toBe(key({}));
});
