import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';

import type { AdminVariant, ProductVariants } from '@/lib/catalog/variants.db';

import { PHONE_QUERY } from '../useIsPhone';
import VariantEditor from '../VariantEditor';

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const variant = (n: number, size: string, over: Partial<AdminVariant> = {}): AdminVariant => ({
  id: ID(n), options: [size], title: size, sku: `TEE-${size}`, barcode: null, priceCents: 2000,
  salePriceCents: null, costCents: null, weight: 6, weightUnit: 'oz', requiresShipping: true,
  trackInventory: true, allowBackorder: false, imageMediaId: null, imageUrl: null, isActive: true,
  sourcingUrl: null, onHand: 5, available: 5, ...over,
});

const data: ProductVariants = {
  version: 'v1',
  options: [{ id: ID(100), name: 'Size', values: ['S', 'M', 'L'].map((value, i) => ({ id: ID(101 + i), value, swatch: null })) }],
  variants: [
    variant(1, 'S', { salePriceCents: 1500 }),
    variant(2, 'M', { onHand: 0 }),
    variant(3, 'L', { trackInventory: false, isActive: false }),
  ],
};

const fetchMock = global.fetch as unknown as ReturnType<typeof jest.fn>;
const reply = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 300, status, json: async () => body });
const puts = () =>
  (fetchMock.mock.calls as [string, RequestInit?][])
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => JSON.parse(String(init?.body)));

const desktopMatchMedia = window.matchMedia;
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: query === PHONE_QUERY, media: query, onchange: null, addEventListener: jest.fn(),
    removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});
afterAll(() => {
  window.matchMedia = desktopMatchMedia;
});
beforeEach(() => {
  fetchMock.mockReset();
});

async function open(loaded: ProductVariants = data) {
  fetchMock.mockReturnValueOnce(reply(200, { success: true, data: loaded }));
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <VariantEditor productId="p1" images={[]} />
    </MantineProvider>
  );
  await screen.findByRole('region', { name: 'Options and variants' });
  return user;
}

const row = (title: string) => screen.getByRole('button', { name: new RegExp(`^${title} `) });
const save = () => screen.getByRole('button', { name: 'Save variants' });

it('lists each variant by name with its price and stock, and draws no table', async () => {
  await open();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(row('S')).toHaveTextContent(/\$20\.00 \$15\.00 5 in stock/);
  expect(row('M')).toHaveTextContent('Out of stock');
  expect(row('L')).toHaveTextContent(/Hidden.*Not tracked/);
});

it('edits a variant in the sheet, walks to the next and saves only when asked', async () => {
  const user = await open();
  await user.click(row('M'));
  const sheet = await screen.findByRole('dialog', { name: 'M' });
  await user.clear(within(sheet).getByLabelText('Price for M'));
  await user.type(within(sheet).getByLabelText('Price for M'), '31');
  await user.click(within(sheet).getByRole('button', { name: 'Next variant' }));
  expect(screen.getByRole('dialog', { name: 'L' })).toBeInTheDocument();
  expect(screen.getByLabelText('Price for L')).toHaveValue('20.00');
  expect(screen.getByRole('button', { name: 'Next variant' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(puts()).toHaveLength(0);
  expect(row('M')).toHaveTextContent(/Edited.*\$31\.00/);

  fetchMock.mockReturnValueOnce(reply(200, { success: true, data }));
  await user.click(save());
  await waitFor(() => expect(puts()).toHaveLength(1));
  expect(puts()[0].variants.map((v: { priceCents: number }) => v.priceCents)).toEqual([2000, 3100, 2000]);
});

it('says how many variants a refused save is about and focuses the first', async () => {
  const user = await open();
  await user.click(row('M'));
  await user.type(screen.getByLabelText('Sale price for M'), '90');
  await user.click(screen.getByRole('button', { name: 'Done' }));
  await user.click(save());

  expect(screen.getByText('Nothing was saved. 1 variant needs fixing, marked above.')).toBeInTheDocument();
  expect(row('M')).toHaveTextContent('A sale price must be below the price');
  await waitFor(() => expect(row('M')).toHaveFocus());

  await user.click(row('M'));
  const sale = screen.getByLabelText('Sale price for M');
  expect(sale).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('dialog')).toHaveTextContent('A sale price must be below the price');
  await user.clear(sale);
  expect(sale).toHaveAttribute('aria-invalid', 'false');
});

it('treats a refusal the server reports by row the same way', async () => {
  const user = await open();
  await user.click(row('S'));
  await user.type(screen.getByLabelText('Barcode for S'), '1');
  await user.click(screen.getByRole('button', { name: 'Done' }));
  fetchMock.mockReturnValueOnce(
    reply(400, { success: false, error: 'Bad barcode', issues: [{ path: ['variants', 2, 'barcode'], message: 'Bad barcode' }] })
  );
  await user.click(save());
  expect(await screen.findByText('Nothing was saved. 1 variant needs fixing, marked above.')).toBeInTheDocument();
  expect(row('L')).toHaveTextContent('Bad barcode');
});

it('selects rows to bulk edit and remove', async () => {
  const user = await open();
  await user.click(screen.getByRole('button', { name: 'Select' }));
  await user.click(screen.getByRole('checkbox', { name: 'Select S' }));
  await user.click(screen.getByRole('checkbox', { name: 'Select M' }));
  expect(screen.getByText('2 selected')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Set to'), '12');
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByRole('checkbox', { name: 'Select S' })).not.toBeInTheDocument();
  expect(row('S')).toHaveTextContent('$12.00');
  expect(row('L')).toHaveTextContent('$20.00');

  await user.click(screen.getByRole('button', { name: 'Select' }));
  await user.click(screen.getByRole('button', { name: 'Select all 3 matching' }));
  expect(screen.getByRole('button', { name: 'Remove selected' })).toBeDisabled();
});

it('folds the options away until asked', async () => {
  const user = await open();
  const toggle = screen.getByRole('button', { name: 'Edit options' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('3 options')).toBeInTheDocument();
  expect(screen.queryByLabelText('Option 1 name')).not.toBeInTheDocument();
  await user.click(toggle);
  expect(screen.getByLabelText('Option 1 name')).toHaveValue('Size');
  expect(screen.getByRole('button', { name: 'Hide options' })).toHaveAttribute('aria-expanded', 'true');
});

it('shows the add-option form at once, and stays open after the first option', async () => {
  const user = await open({ version: 'v1', options: [], variants: [{ ...variant(1, 'S'), options: [] }] });
  expect(screen.queryByRole('button', { name: 'Edit options' })).not.toBeInTheDocument();
  await user.type(screen.getByLabelText('New option name'), 'Size');
  await user.type(screen.getByLabelText('New option values'), 'S, M');
  await user.click(screen.getByRole('button', { name: 'Add option' }));
  expect(screen.getByRole('button', { name: 'Hide options' })).toBeInTheDocument();
  expect(screen.getByText(/existing variant is now S/)).toBeInTheDocument();
  expect(row('M')).toHaveTextContent('(new)');
});

it('pages a long list, and Previous and Next cross the page', async () => {
  const names = Array.from({ length: 60 }, (_, i) => `n${i}`);
  const user = await open({
    version: 'v1',
    options: [{ id: ID(100), name: 'Size', values: names.map((value, i) => ({ id: ID(101 + i), value, swatch: null })) }],
    variants: names.map((name, i) => variant(i + 1, name)),
  });
  expect(within(screen.getByRole('list', { name: 'Variants' })).getAllByRole('listitem')).toHaveLength(50);
  await user.click(row('n49'));
  await user.click(screen.getByRole('button', { name: 'Next variant' }));
  expect(screen.getByRole('dialog', { name: 'n50' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  expect(row('n50')).toBeInTheDocument();
}, 30000);
