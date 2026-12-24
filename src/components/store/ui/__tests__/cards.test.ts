import { CARD_DECORATIONS, CARD_STYLES, CARD_TILTS, resolveTheme } from '@/lib/storefront-theme';

import { cardLook, surfaceAttribute } from '../cards';

const plain = resolveTheme({});
const dressed = resolveTheme({
  surfaces: { one: { background: '#f7f0e0' } },
  cards: { style: 'paper', surface: 'one', decoration: 'tape', tilt: 'slight' },
});

describe('cardLook', () => {
  it('only names the surface when nobody chose anything', () => {
    expect(cardLook(plain)).toEqual({ 'data-surface': 'card' });
    expect(cardLook(plain, {}, { open: true })).toEqual({});
  });

  it('dresses every card the way the shop asked', () => {
    expect(cardLook(dressed)).toEqual({
      className: 'card',
      'data-surface': 'one',
      'data-card': 'paper',
      'data-decoration': 'tape',
      'data-tilt': 'slight',
    });
  });

  it('puts an open item on a padded card once there is a style', () => {
    expect(cardLook(dressed, {}, { open: true }).className).toBe('card padded');
    expect(cardLook(plain, { cardDecoration: 'pin', cardTilt: 'slight' }, { open: true })).toEqual({});
  });

  it('lets a section overrule the shop, back to nothing', () => {
    const look = cardLook(dressed, { cardStyle: 'ticket', cardSurface: 'card', cardDecoration: 'none', cardTilt: 'none' });
    expect(look).toEqual({ className: 'card', 'data-surface': 'card', 'data-card': 'ticket' });
  });

  it('decorates a card that kept its own style', () => {
    const look = cardLook(plain, { cardDecoration: 'corners' });
    expect(look).toEqual({ className: 'card', 'data-surface': 'card', 'data-decoration': 'corners' });
  });

  it('falls back to the card colour when the surface has none yet', () => {
    expect(cardLook(plain, { cardSurface: 'two' })).toEqual({ 'data-surface': 'card' });
  });

  it.each([['cardStyle', 'neon'], ['cardDecoration', '"><b>'], ['cardTilt', 45]])(
    'ignores a %s it does not know',
    (field, value) => {
      expect(cardLook(plain, { [field]: value })).toEqual({ 'data-surface': 'card' });
    },
  );

  it('passes every offered choice through', () => {
    for (const cardStyle of CARD_STYLES)
      for (const cardDecoration of CARD_DECORATIONS)
        for (const cardTilt of CARD_TILTS) {
          const look = cardLook(plain, { cardStyle, cardDecoration, cardTilt });
          expect(look['data-card'] ?? 'theme').toBe(cardStyle);
          expect(look['data-decoration'] ?? 'none').toBe(cardDecoration);
          expect(look['data-tilt'] ?? 'none').toBe(cardTilt);
        }
  });
});

describe('surfaceAttribute', () => {
  it('names a surface that exists and leaves the page alone', () => {
    expect(surfaceAttribute(dressed, 'one')).toBe('one');
    expect(surfaceAttribute(dressed, 'page')).toBeUndefined();
    expect(surfaceAttribute(plain, 'two')).toBeUndefined();
  });
});
