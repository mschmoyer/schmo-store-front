import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StorefrontVariant } from '@/lib/catalog/variants';

import { CartProvider } from '../../cart/CartProvider';
import { ProductGallery } from '../ProductGallery';
import { VariantPurchasePanel } from '../VariantPurchasePanel';
import { VariantSelectionProvider } from '../VariantSelection';

const STORE = '650e8400-e29b-41d4-a716-446655440001';
const PRODUCT = '850e8400-e29b-41d4-a716-446655440002';

const variant = (options: string[], over: Partial<StorefrontVariant> = {}): StorefrontVariant => ({
  id: options.join('-'), sku: `SKU-${options.join('-')}`, options, priceCents: 2000, compareAtCents: null,
  available: true, stock: 9, backorder: false, imageUrl: null, ...over,
});
const OPTIONS = [
  { name: 'Size', values: [{ value: 'L', swatch: null }, { value: 'XL', swatch: null }] },
  { name: 'Color', values: [{ value: 'Black', swatch: '#000000' }, { value: 'White', swatch: '#ffffff' }] },
];
const VARIANTS = [
  variant(['L', 'Black'], { stock: 2 }),
  variant(['XL', 'Black'], { priceCents: 2600, imageUrl: '/xl.png' }),
  variant(['XL', 'White'], { available: false, stock: 0 }),
];

function show(linked: string | null = null, variants = VARIANTS) {
  return render(
    <CartProvider storeId={STORE}>
      <VariantSelectionProvider options={OPTIONS} variants={variants} linkedVariantId={linked}>
        <ProductGallery images={['/main.png', '/xl.png']} name="T-Shirt" sku="T" />
        <VariantPurchasePanel productId={PRODUCT} productName="T-Shirt" currency="USD" cartHref="/cart" lowStockThreshold={5} />
      </VariantSelectionProvider>
    </CartProvider>,
  );
}
const cart = () => JSON.parse(window.localStorage.getItem('cart') ?? '[]');

describe('choosing a variant', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/product/t-shirt?preset=x');
    global.fetch = jest.fn(async () => { throw new Error('offline'); }) as never;
  });

  it('chooses nothing for the shopper, and will not add until they have', async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getAllByRole('radio').some((input) => (input as HTMLInputElement).checked)).toBe(false);
    expect(screen.getByText('From $20.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose size and color' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'XL' }));
    expect(screen.getByRole('button', { name: 'Choose color' })).toBeDisabled();
    expect(window.location.search).toBe('?preset=x');
  });

  it('adds exactly what was chosen, and keeps two sizes apart', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('radio', { name: 'Black' }));
    await user.click(screen.getByRole('radio', { name: 'XL' }));
    expect(screen.getByText('$26.00')).toBeInTheDocument();
    expect(screen.getByText('SKU SKU-XL-Black')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add to cart' }));
    await waitFor(() => expect(cart()).toHaveLength(1));
    await user.click(screen.getByRole('radio', { name: 'L' }));
    await user.click(await screen.findByRole('button', { name: 'Add to cart' }, { timeout: 3000 }));
    await waitFor(() => expect(cart().map((line: Record<string, unknown>) => [line.product_id, line.variant_id, line.quantity]))
      .toEqual([[PRODUCT, 'XL-Black', 1], [PRODUCT, 'L-Black', 1]]));
  });

  it('puts the variant in the address and opens on one that was shared, even sold out', async () => {
    const user = userEvent.setup();
    const { unmount } = show();
    await user.click(screen.getByRole('radio', { name: 'L' }));
    await user.click(screen.getByRole('radio', { name: 'Black' }));
    expect(window.location.search).toBe('?preset=x&variant=L-Black');
    unmount();

    show('XL-White');
    expect(screen.getByRole('radio', { name: /^XL/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Out of stock' })).toBeDisabled();
  });

  it('says in words what is sold out or not made, and lets the shopper switch to it', async () => {
    const user = userEvent.setup();
    show('L-Black');
    const white = screen.getByRole('radio', { name: 'White, not made with your other choices' });
    await user.click(white);
    expect(white).toBeChecked();
    expect(screen.getByRole('radio', { name: 'XL, sold out' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /^L/ })).not.toBeChecked();
  });

  it('works from the keyboard', async () => {
    const user = userEvent.setup();
    show('XL-Black');
    screen.getByRole('radio', { name: 'XL' }).focus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('radio', { name: 'L' })).toBeChecked();
    expect(window.location.search).toContain('variant=L-Black');
  });

  it('shows the variant’s picture, and lowers the quantity to what that variant has', async () => {
    const user = userEvent.setup();
    show('L-Black');
    expect(screen.getByAltText(/image 1 of 2/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'XL' }));
    expect(screen.getByAltText(/image 2 of 2/)).toBeInTheDocument();
    const quantity = screen.getByRole('spinbutton', { name: 'Quantity' });
    await user.clear(quantity);
    await user.type(quantity, '6');
    await user.tab();
    await user.click(screen.getByRole('radio', { name: 'L' }));
    expect(quantity).toHaveValue(2);
  });
});
