/**
 * The product form on a product with options: the per-variant fields are gone and are not sent.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';

import type { Product } from '@/types/database';

import ProductEditForm, { type ProductEditFormProps } from '../ProductEditForm';
import type { ProductTab } from '../productTabs';

/* Both load editors and drag-and-drop that have nothing to do with what is saved here. */
jest.mock('../RichTextEditor', () => ({ __esModule: true, default: () => null }));
jest.mock('../ImageGalleryManager', () => ({ __esModule: true, default: () => null }));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: jest.fn(),
    removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

const product = {
  id: 'p1', name: 'Tee', sku: 'TEE', slug: 'tee', base_price: 20, sale_price: null,
  cost_price: 5, override_price: null, weight: 6, weight_unit: 'oz', track_inventory: true,
  allow_backorder: false, is_active: true, tags: [], gallery_images: [],
} as unknown as Product;

/** The form with the open tab held for it, as the page does. */
function Editor(props: Omit<ProductEditFormProps, 'tab' | 'onTabChange'>) {
  const [tab, setTab] = React.useState<ProductTab>('details');
  return (
    <MantineProvider env="test">
      <ProductEditForm {...props} tab={tab} onTabChange={setTab} />
    </MantineProvider>
  );
}

const openTab = (name: RegExp | string) => userEvent.click(screen.getByRole('tab', { name }));

async function saveRenamed(hasOptions: boolean): Promise<Record<string, unknown>> {
  const sent: Record<string, unknown>[] = [];
  const user = userEvent.setup();
  render(
    <Editor
      product={{ ...product, has_options: hasOptions } as Product}
      categories={[]}
      onSave={async (body) => {
        sent.push(body as Record<string, unknown>);
      }}
    />
  );
  await user.type(screen.getByLabelText('Product Name'), '!');
  await user.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0];
}

const PER_VARIANT = [
  'sku', 'base_price', 'override_price', 'sale_price', 'cost_price', 'weight', 'weight_unit',
  'track_inventory', 'allow_backorder',
];

it('hides the per-variant fields, says why, and leaves them out of the save', async () => {
  const body = await saveRenamed(true);
  expect(screen.getByText(/SKU and barcode are set per variant/)).toBeVisible();
  await openTab('Pricing');
  expect(screen.getByText(/Price and cost are set per variant/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Variants' }));
  expect(screen.getByRole('tab', { name: 'Variants' })).toHaveAttribute('aria-selected', 'true');
  for (const label of ['SKU', 'Price', 'Cost Price', 'Weight']) {
    expect(screen.queryByRole('textbox', { name: new RegExp(`^${label}`) })).not.toBeInTheDocument();
  }
  expect(screen.queryByText('Allow backorders')).not.toBeInTheDocument();
  for (const field of PER_VARIANT) expect(body).not.toHaveProperty(field);
  expect(body).toMatchObject({ name: 'Tee!' });
});

it('keeps them on a product without options', async () => {
  const body = await saveRenamed(false);
  expect(screen.getByRole('textbox', { name: /^SKU/ })).toHaveValue('TEE');
  for (const field of PER_VARIANT) expect(body).toHaveProperty(field);
});

describe('sourcing', () => {
  const suppliers = [
    { id: 's1', name: 'Printify', is_active: true },
    { id: 's2', name: 'Old mill', is_active: false },
    { id: 's3', name: 'Closed shop', is_active: false },
  ];

  function show(over: Partial<Product> = {}) {
    const onSave = jest.fn(async (body: unknown) => void body);
    render(
      <Editor product={{ ...product, ...over } as Product} categories={[]} suppliers={suppliers}
        onSave={onSave} />
    );
    return onSave;
  }

  it('saves the supplier and the link', async () => {
    const user = userEvent.setup();
    const onSave = show();
    await openTab('Sourcing');
    await user.click(screen.getByRole('textbox', { name: 'Supplier' }));
    await user.click(await screen.findByRole('option', { name: 'Printify' }));
    await user.click(screen.getByLabelText('Sourcing link'));
    await user.paste('https://printify.com/app/1');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ supplier_id: 's1', sourcing_url: 'https://printify.com/app/1' })
    ));
  });

  it('refuses an unsafe link before sending it', async () => {
    const user = userEvent.setup();
    const onSave = show();
    await openTab('Sourcing');
    await user.click(screen.getByLabelText('Sourcing link'));
    await user.paste('javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('The link has to start with https://')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps an inactive supplier only where it is already chosen', async () => {
    show({ supplier_id: 's2' } as Partial<Product>);
    await openTab('Sourcing');
    expect(screen.getByRole('textbox', { name: 'Supplier' })).toHaveValue('Old mill (inactive)');
    await userEvent.click(screen.getByRole('textbox', { name: 'Supplier' }));
    expect(screen.queryByRole('option', { name: /Closed shop/ })).not.toBeInTheDocument();
  });
});

describe('tabs', () => {
  const show = (over: Partial<ProductEditFormProps> = {}) => {
    const onSave = jest.fn(async (body: unknown) => void body);
    const props = { product, categories: [], onSave, ...over };
    const view = render(<Editor {...props} />);
    return { onSave, again: (next: Partial<ProductEditFormProps>) => view.rerender(<Editor {...props} {...next} />) };
  };
  const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  const selected = () => screen.getByRole('tab', { selected: true });

  it('keeps edits made on several tabs and saves them together', async () => {
    const { onSave } = show();
    await userEvent.type(screen.getByLabelText('Product Name'), '!');
    await openTab('SEO');
    expect(screen.getByLabelText('Product Name')).not.toBeVisible();
    await userEvent.type(screen.getByLabelText('Meta Title'), 'A tee');
    await openTab('Details');
    expect(screen.getByLabelText('Product Name')).toHaveValue('Tee!');
    await save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Tee!', meta_title: 'A tee' }));
  });

  it('opens the tab with the first problem, and marks every tab that has one', async () => {
    const { onSave } = show();
    await openTab('SEO');
    await userEvent.click(screen.getByLabelText('Meta Title'));
    await userEvent.paste('x'.repeat(61));
    await openTab('Sourcing');
    await userEvent.type(screen.getByLabelText('Sourcing link'), 'http://a.com');
    await openTab('Images');
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(selected()).toHaveAccessibleName(/^Sourcing\s*1 to fix$/);
    expect(screen.getByLabelText('Sourcing link')).toHaveFocus();
    expect(screen.getByRole('tab', { name: /^SEO\s*1 to fix$/ })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Sourcing link'), 'x');
    expect(selected()).toHaveAccessibleName('Sourcing');
  });

  it('takes the merchant to the field the server refused', async () => {
    const { again } = show();
    await openTab('Images');
    again({ errors: { slug: 'That address is taken' } });
    await waitFor(() => expect(selected()).toHaveAccessibleName(/^Details/));
    expect(screen.getByLabelText(/URL Slug/)).toHaveFocus();
    expect(screen.getAllByText(/That address is taken/).length).toBeGreaterThan(0);
  });

  it('moves with the arrow keys', async () => {
    show();
    await openTab('Details');
    await userEvent.keyboard('{ArrowRight}');
    expect(selected()).toHaveAccessibleName('Images');
    await userEvent.keyboard('{End}{Enter}');
    expect(selected()).toHaveAccessibleName('Analytics');
  });

  it('keeps the variant editor mounted, says when it is unsaved, and offers the product save only when needed', async () => {
    show({ variants: <input aria-label="Variant" />, variantsUnsaved: true });
    await userEvent.type(screen.getByLabelText('Variant'), 'XL');
    await openTab(/^Variants\s*\(unsaved changes\)$/);
    expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument();
    await openTab('Details');
    await userEvent.type(screen.getByLabelText('Product Name'), '!');
    await openTab(/^Variants/);
    expect(screen.getByLabelText('Variant')).toHaveValue('XL');
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent('Variants save separately');
  });
});

describe('phone layout and saving', () => {
  const show = (over: Partial<Product> = {}, props: Partial<ProductEditFormProps> = {}) =>
    render(<Editor product={{ ...product, ...over } as Product} categories={[]} onSave={async () => undefined} {...props} />);
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('discards back to the stored product, after asking', async () => {
    const onDiscard = jest.fn();
    const ask = jest.spyOn(window, 'confirm').mockReturnValue(false);
    show({}, { onDiscard });
    const discard = screen.getByRole('button', { name: 'Discard' });
    expect(discard).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Product Name'), '!');
    await userEvent.click(discard);
    expect(screen.getByLabelText('Product Name')).toHaveValue('Tee!');
    ask.mockReturnValue(true);
    await userEvent.click(discard);
    expect(screen.getByLabelText('Product Name')).toHaveValue('Tee');
    expect(onDiscard).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
  });

  it('boxes only the errors that have no field', () => {
    const view = show();
    view.rerender(
      <Editor product={product} categories={[]} onSave={async () => undefined}
        errors={{ sku: 'SKU taken', general: 'Someone else saved' }} />
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Someone else saved');
    expect(screen.getByRole('alert')).not.toHaveTextContent('SKU taken');
    expect(screen.getByText('SKU taken')).toBeInTheDocument();
  });

  it('names every switch', async () => {
    show();
    expect(screen.getByRole('switch', { name: 'Visible in store' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Featured Product' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Digital Product' })).toBeInTheDocument();
    await openTab('Stock & shipping');
    expect(screen.getByRole('switch', { name: 'Track inventory' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Allow backorders' })).toBeInTheDocument();
  });

  it('checks a sale price against the price, not against an override that replaces it', async () => {
    const onSave = jest.fn(async (body: unknown) => void body);
    const priced = { ...product, base_price: 100, sale_price: 80, override_price: 60 } as Product;
    const { unmount } = render(<Editor product={priced} categories={[]} onSave={onSave} />);
    await userEvent.type(screen.getByLabelText('Product Name'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    unmount();

    render(<Editor product={{ ...priced, sale_price: 100 }} categories={[]} onSave={onSave} />);
    await userEvent.type(screen.getByLabelText('Product Name'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('The sale price must be below the price')).toBeInTheDocument();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('claims a sale discount only when the sale price is what is charged', async () => {
    show({ sale_price: 15, override_price: 18 } as Partial<Product>);
    await openTab('Pricing');
    expect(screen.getByText(/The override price wins/)).toBeInTheDocument();
    expect(screen.queryByText(/Sale discount/)).not.toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Override Price'));
    expect(screen.getByText(/Sale discount/)).toHaveTextContent('25%');
  });

  it('shows where stock stands and where to change it', async () => {
    show({ available: 117, committed: 3, on_hand: 120 } as unknown as Partial<Product>);
    await openTab('Stock & shipping');
    expect(screen.getByText('117 available · 3 committed · 120 on hand')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change stock' })).toHaveAttribute('href', '/admin/inventory?search=TEE');
  });

  it('asks the inventory page for a draft, which it would otherwise leave out', async () => {
    show({ is_active: false });
    await openTab('Stock & shipping');
    expect(screen.getByRole('link', { name: 'Change stock' }))
      .toHaveAttribute('href', '/admin/inventory?search=TEE&is_active=all');
  });

  it('lists every section in the picker with what it has to say', async () => {
    show({}, { statuses: { images: { text: 'No image', warn: true } }, variantsUnsaved: true });
    await userEvent.click(screen.getByRole('button', { name: /^Section:/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Go to' });
    expect(within(sheet).getByRole('button', { name: /^Images\s*No image$/ })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /^Variants\s*Unsaved$/ })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /^Details/ })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(within(sheet).getByRole('button', { name: /^SEO/ }));
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('SEO');
  });
});
