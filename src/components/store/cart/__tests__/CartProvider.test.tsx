import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CartView } from '../CartView';
import { CartProvider } from '../CartProvider';
import { rememberHold } from '../cart-lines';

const STORE = '650e8400-e29b-41d4-a716-446655440001';
const SHIRT = '850e8400-e29b-41d4-a716-446655440002';
const MUG = '850e8400-e29b-41d4-a716-446655440003';

type Line = { product_id: string; variant_id: string | null; quantity: number };
const sent: Record<string, unknown>[] = [];

/** Answer validation the way the route does, dropping the lines `refuse` picks. */
function server(refuse: (line: Line) => string | null = () => null) {
  global.fetch = jest.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { items: Line[] };
    sent.push(body);
    return {
      ok: true,
      json: async () => ({ data: {
        items: body.items.filter((line) => !refuse(line)).map((line) => ({
          ...line, name: line.product_id === SHIRT ? 'T-Shirt' : 'Mug', variant_title: line.variant_id && `${line.variant_id} / Black`,
          sku: 'S', slug: 's', price: 20, thumbnail_url: '', max_quantity: 9 })),
        removed: body.items.filter(refuse).map((line) => ({ ...line, message: refuse(line) })),
      } }),
    };
  }) as never;
}
const save = (lines: Record<string, unknown>[]) =>
  window.localStorage.setItem('cart', JSON.stringify(lines.map((line) => ({ quantity: 1, store_id: STORE, ...line }))));
const stored = () => JSON.parse(window.localStorage.getItem('cart') ?? '[]');
const show = () => render(<CartProvider storeId={STORE}><CartView storeId={STORE} storeSlug="shop" currency="USD" /></CartProvider>);

describe('the cart with variants', () => {
  beforeEach(() => { window.localStorage.clear(); sent.length = 0; server(); });

  it('changes, removes and restores one size without touching the other', async () => {
    const user = userEvent.setup();
    save([{ product_id: SHIRT, variant_id: 'L' }, { product_id: SHIRT, variant_id: 'XL' }]);
    show();
    await user.click(await screen.findByRole('button', { name: 'Increase quantity of T-Shirt, XL / Black' }));
    await waitFor(() => expect(stored().map((line: Line) => line.quantity)).toEqual([1, 2]));
    expect(screen.getAllByRole('link', { name: 'T-Shirt' }).map((link) => link.getAttribute('href')))
      .toEqual(['/store/shop/product/s?variant=L', '/store/shop/product/s?variant=XL']);
    await user.click(screen.getByRole('button', { name: 'Remove T-Shirt, L / Black' }));
    expect(stored().map((line: Line) => line.variant_id)).toEqual(['XL']);
    expect(screen.getByText('Removed “T-Shirt (L / Black)”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(stored().map((line: Line) => line.variant_id)).toEqual(['XL', 'L']);
  });

  it('keeps a cart saved before options existed', async () => {
    save([{ product_id: MUG }]);
    show();
    expect(await screen.findByRole('link', { name: 'Mug' })).toHaveAttribute('href', '/store/shop/product/s');
    expect(sent[0].items).toEqual([{ product_id: MUG, variant_id: null, quantity: 1 }]);
    expect(stored()).toHaveLength(1);
  });

  it('drops only the line refused, and says why', async () => {
    server((line) => (line.variant_id === null ? 'Choose the options you want for T-Shirt.' : null));
    save([{ product_id: SHIRT }, { product_id: SHIRT, variant_id: 'L' }]);
    show();
    expect(await screen.findByText(/Choose the options you want for T-Shirt\./)).toBeInTheDocument();
    await waitFor(() => expect(stored().map((line: Line) => line.variant_id)).toEqual(['L']));
    // Pruning it asks the server again, which now finds nothing wrong. The reason has to survive that.
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: /Increase quantity/ })).toBeEnabled());
    expect(screen.getByText(/Choose the options you want for T-Shirt\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Increase quantity/ }));
    await waitFor(() => expect(screen.queryByText(/Choose the options/)).not.toBeInTheDocument());
  });

  it('names its own hold when it asks what is left', async () => {
    rememberHold(STORE, 'hold-1');
    save([{ product_id: SHIRT, variant_id: 'L' }]);
    show();
    await waitFor(() => expect(sent[0]?.previousHoldId).toBe('hold-1'));
  });
});
