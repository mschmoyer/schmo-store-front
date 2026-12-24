import { render, screen } from '@testing-library/react';

import type { ProductRecord } from '@/app/store/_lib/types';
import { resolveTheme, type ThemeProductCard } from '@/lib/storefront-theme';

import { ProductCard } from '../ProductCard';
import { ProductGrid } from '../ProductGrid';

jest.mock('../AddToCartButton', () => ({ AddToCartButton: () => <button type="button">Quick add</button> }));

const mug = {
  id: 'p1', name: 'Mug', sku: 'MUG-1', slug: 'mug', price: 1000, compareAtPrice: null, priceVaries: false,
  galleryImages: [], tags: ['stoneware', 'gift'], shortDescription: 'Holds tea.', featuredImageUrl: '/mug.png',
  stockQuantity: 50, lowStockThreshold: 5, trackInventory: true, allowBackorder: false, hasOptions: false,
} as unknown as ProductRecord;

const draw = (card: Partial<ThemeProductCard> = {}, product: Partial<ProductRecord> = {}) =>
  render(
    <ProductCard
      product={{ ...mug, ...product }}
      storeSlug="shop"
      currency="USD"
      card={{ ...resolveTheme({}).productCard, ...card }}
    />,
  ).container;

describe('ProductCard', () => {
  it('shows none of the extras unless asked', () => {
    const root = draw();
    expect(root.textContent).not.toMatch(/stoneware|MUG-1|Holds tea/);
    expect(root.textContent).toContain('In stock');
    expect(root.querySelector('h3')!.className).toBe('name');
    expect(root.querySelector('article')!.className).toBe('card cardBoxed');
  });

  it('puts the first tag on the photograph, as text', () => {
    draw({ showTag: true, badgeStyle: 'stamp' });
    expect(screen.getByText('stoneware').dataset.look).toBe('stamp');
    expect(screen.queryByText('gift')).toBeNull();
  });

  it('draws no badge for a product without tags', () => {
    expect(draw({ showTag: true }, { tags: [] }).querySelector('.tag')).toBeNull();
  });

  it.each([
    [{ stockQuantity: 50 }, null],
    [{ trackInventory: false }, null],
    [{ stockQuantity: 2 }, 'Only 2 left'],
    [{ stockQuantity: 0 }, 'Out of stock'],
    [{ stockQuantity: 0, allowBackorder: true }, 'On backorder'],
  ])('with availability hidden, %j says %s', (product, says) => {
    const stock = draw({ showStock: false }, product).querySelector('.stock');
    expect(stock?.textContent ?? null).toBe(says);
  });

  it('sets the name larger', () => {
    expect(draw({ nameSize: 'large' }).querySelector('h3')!.className).toBe('name nameLarge');
  });

  it('keeps the SKU line for a product without one, so a row stays level', () => {
    expect(draw({ showSku: true }).querySelector('.sku')!.textContent).toBe('MUG-1');
    expect(draw({ showSku: true }, { sku: '' }).querySelector('.sku')).not.toBeNull();
  });
});

describe('a grid of tickets', () => {
  const stub = (products: ProductRecord[], card = {}) =>
    render(
      <ProductGrid
        products={products}
        storeSlug="shop"
        currency="USD"
        card={{ ...resolveTheme({}).productCard, ...card }}
        look={{ className: 'card', 'data-surface': 'card', 'data-card': 'ticket' }}
      />,
    ).container.querySelector<HTMLElement>('.grid')!.getAttribute('style')!;

  it('tears every card at the same height, with room for availability only when it shows', () => {
    expect(stub([mug])).toContain('--_foot-stub');
    expect(stub([mug])).toContain('1.2 * var(--st-small)');
    expect(stub([mug], { showStock: false })).not.toContain('1.2 * var(--st-small)');
    expect(stub([mug, { ...mug, id: 'p2', stockQuantity: 1 }], { showStock: false })).toContain('1.2 * var(--st-small)');
  });
});
