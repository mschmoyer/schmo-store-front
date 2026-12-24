/**
 * A shop's title and icons: its own when set, its initial otherwise, and never the platform's.
 */

import { shopIcons, shopInitial, shopLogo, shopTitle } from '../identity';
import { resolveTheme } from '../resolve';

const UPLOAD = '/api/media/3f2b8c1e-5a4d-4c6b-9e7f-0a1b2c3d4e5f';
const OTHER = '/api/media/9d8c7b6a-1234-4321-8abc-def012345678';
const LOOK = { brand: { color: '#1b4dff', surface: '#FFF' } } as const;

const icons = (identity = {}) => shopIcons(resolveTheme({ ...LOOK, identity }), 'Fernwood Goods');

it('draws the initial on the brand colour until there is an icon', () => {
  expect(icons()).toEqual({
    tab: '/api/shop-icon?size=32&letter=F&ground=1b4dff&ink=ffffff',
    home: '/api/shop-icon?size=180&letter=F&ground=1b4dff&ink=ffffff',
    android: '/api/shop-icon?size=192&letter=F&ground=1b4dff&ink=ffffff',
  });
});

it('asks for an upload as a PNG in each size, on the page colour where a phone would paint black', () => {
  expect(icons({ icon: UPLOAD })).toEqual({
    tab: `${UPLOAD}?icon=32`,
    home: `${UPLOAD}?icon=180&on=ffffff`,
    android: `${UPLOAD}?icon=192&on=ffffff`,
  });
});

it('lets either icon stand in for the other, and uses both when both are set', () => {
  expect(icons({ appIcon: UPLOAD }).tab).toBe(`${UPLOAD}?icon=32`);
  const both = icons({ icon: UPLOAD, appIcon: OTHER });
  expect(both.tab).toContain(UPLOAD);
  expect(both.home).toContain(OTHER);
});

it('links an image on another site as it is, and ignores one that is unsafe', () => {
  expect(icons({ icon: 'https://cdn.example.com/i.png' }).tab).toBe('https://cdn.example.com/i.png');
  for (const icon of ['javascript:alert(1)', 'http://example.com/i.png', '//evil.test/i.png', 'data:image/png;base64,AA']) {
    expect(icons({ icon }).tab).toContain('/api/shop-icon');
    expect(shopLogo(resolveTheme({ identity: { logo: icon } }))).toBe('');
  }
});

it.each([
  ['Fernwood Goods', 'F'],
  ['  the attic', 'T'],
  ['Éclair', 'E'],
  ['“Quoted”', 'Q'],
  ['7th Street', '7'],
  ['東京ストア', ''],
  ['!!!', ''],
])('stands for %s with "%s"', (name, letter) => {
  expect(shopInitial(name)).toBe(letter);
});

it('titles a shop with its own words, or the fallback when they are blank', () => {
  expect(shopTitle(resolveTheme({ identity: { title: ' Hand-thrown pots ' } }), 'Fernwood')).toBe('Hand-thrown pots');
  expect(shopTitle(resolveTheme({ identity: { title: '   ' } }), 'Fernwood')).toBe('Fernwood');
  expect(shopTitle(resolveTheme({}), 'Fernwood')).toBe('Fernwood');
});
