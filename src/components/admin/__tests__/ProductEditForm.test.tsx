/**
 * The product form on a product with options: the per-variant fields are gone and are not sent.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';

import type { Product } from '@/types/database';

import ProductEditForm from '../ProductEditForm';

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

async function saveRenamed(hasOptions: boolean): Promise<Record<string, unknown>> {
  const sent: Record<string, unknown>[] = [];
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <ProductEditForm
        product={{ ...product, has_options: hasOptions } as Product}
        categories={[]}
        onSave={async (body) => {
          sent.push(body as Record<string, unknown>);
        }}
        onCancel={() => undefined}
      />
    </MantineProvider>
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
  expect(screen.getByText(/set\s+per variant under Options and variants/)).toBeInTheDocument();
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
      <MantineProvider env="test">
        <ProductEditForm product={{ ...product, ...over } as Product} categories={[]} suppliers={suppliers}
          onSave={onSave} onCancel={() => undefined} />
      </MantineProvider>
    );
    return onSave;
  }

  it('saves the supplier and the link', async () => {
    const user = userEvent.setup();
    const onSave = show();
    await user.click(screen.getByRole('textbox', { name: 'Supplier' }));
    await user.click(await screen.findByRole('option', { name: 'Printify' }));
    await user.type(screen.getByLabelText('Sourcing link'), 'https://printify.com/app/1');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ supplier_id: 's1', sourcing_url: 'https://printify.com/app/1' })
    ));
  });

  it('refuses an unsafe link before sending it', async () => {
    const user = userEvent.setup();
    const onSave = show();
    await user.type(screen.getByLabelText('Sourcing link'), 'javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('The link has to start with https://')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps an inactive supplier only where it is already chosen', async () => {
    show({ supplier_id: 's2' } as Partial<Product>);
    expect(screen.getByRole('textbox', { name: 'Supplier' })).toHaveValue('Old mill (inactive)');
    await userEvent.click(screen.getByRole('textbox', { name: 'Supplier' }));
    expect(screen.queryByRole('option', { name: /Closed shop/ })).not.toBeInTheDocument();
  });
});
