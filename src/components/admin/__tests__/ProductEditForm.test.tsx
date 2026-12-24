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
