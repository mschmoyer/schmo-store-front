import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';

import type { AdminVariant, ProductVariants } from '@/lib/catalog/variants.db';

import VariantEditor from '../VariantEditor';

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const IMAGE = ID(900);

const variant = (n: number, options: string[], over: Partial<AdminVariant> = {}): AdminVariant => ({
  id: ID(n), options, title: options.join(' / '), sku: `TEE-${n}`, barcode: null, priceCents: 2000,
  salePriceCents: null, costCents: null, weight: 6, weightUnit: 'oz', requiresShipping: true,
  trackInventory: true, allowBackorder: false, imageMediaId: null, imageUrl: null, isActive: true, sourcingUrl: null,
  onHand: 5, available: 5, ...over,
});

const sized = (names = ['S', 'M']): ProductVariants => ({
  version: 'v1',
  options: [{ id: ID(100), name: 'Size', values: names.map((value, i) => ({ id: ID(101 + i), value, swatch: null })) }],
  variants: names.map((name, i) => variant(i + 1, [name])),
});

const fetchMock = global.fetch as unknown as ReturnType<typeof jest.fn>;
const reply = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 300, status, json: async () => body });
const ok = (data: ProductVariants) => reply(200, { success: true, data });
const puts = () =>
  (fetchMock.mock.calls as [string, RequestInit?][])
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => JSON.parse(String(init?.body)));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: jest.fn(),
    removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  fetchMock.mockReset();
});

async function open(data: ProductVariants) {
  fetchMock.mockReturnValueOnce(ok(data));
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <VariantEditor productId="p1" images={[{ id: IMAGE, url: `/api/media/${IMAGE}` }]} />
    </MantineProvider>
  );
  await screen.findByRole('region', { name: 'Options and variants' });
  return user;
}

const save = () => screen.getByRole('button', { name: 'Save variants' });
const retype = async (user: ReturnType<typeof userEvent.setup>, label: string, text: string) => {
  await user.clear(screen.getByLabelText(label));
  await user.type(screen.getByLabelText(label), text);
};

it('explains what happens to the existing variant when options are first added', async () => {
  const user = await open({ version: 'v1', options: [], variants: [variant(1, [], { sku: 'TEE' })] });
  expect(save()).toBeDisabled();
  await user.type(screen.getByLabelText('New option name'), 'Size');
  await user.type(screen.getByLabelText('New option values'), 'S, M');
  await user.click(screen.getByRole('button', { name: 'Add option' }));

  expect(screen.getByText(/existing variant is now S\. It keeps its history and its 5 units/)).toBeInTheDocument();
  expect(screen.getByLabelText('SKU for M')).toHaveValue('TEE-M');
  expect(screen.getByLabelText('Stock for M')).toHaveValue('0');
  expect(screen.getByText('Unsaved variant changes')).toBeInTheDocument();
});

it('sends money as cents and stock only for changed rows', async () => {
  const user = await open(sized());
  await retype(user, 'Price for S', '19.99');
  await retype(user, 'Stock for M', '8');
  fetchMock.mockReturnValueOnce(ok(sized()));
  await user.click(save());

  await waitFor(() => expect(puts()).toHaveLength(1));
  const [body] = puts();
  expect(body.variants[0]).toMatchObject({ priceCents: 1999 });
  expect(body.variants[0].stock).toBeUndefined();
  expect(body.variants[1].stock).toEqual({ from: 5, to: 8 });
  await waitFor(() => expect(screen.queryByText('Unsaved variant changes')).not.toBeInTheDocument());
});

it('highlights the row a refused save points at', async () => {
  const user = await open(sized());
  await retype(user, 'SKU for M', 'TEE-1');
  await user.click(save());
  expect(puts()).toHaveLength(0);
  expect(screen.getByText(/M: SKU "TEE-1" is used twice/)).toBeInTheDocument();
  expect(screen.getByLabelText('SKU for M')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByLabelText('SKU for S')).toHaveAttribute('aria-invalid', 'false');
});

it('lists what would be removed and resends only after confirming', async () => {
  const user = await open(sized());
  await user.click(screen.getByRole('button', { name: 'Remove variant M' }));
  fetchMock.mockReturnValueOnce(
    reply(409, { success: false, error: 'This removes 1 variant.', code: 'CONFIRM_REMOVAL',
      removed: [{ id: ID(2), title: 'M', sku: 'TEE-2', onHand: 5 }] })
  );
  await user.click(save());

  const table = await screen.findByRole('table', { name: 'Variants to be removed' });
  expect(within(table).getByText('TEE-2')).toBeInTheDocument();
  expect(puts()).toHaveLength(1);
  expect(puts()[0].confirmRemoval).toBeUndefined();

  fetchMock.mockReturnValueOnce(ok(sized(['S'])));
  await user.click(screen.getByRole('button', { name: 'Remove 1 and save' }));
  await waitFor(() => expect(puts()).toHaveLength(2));
  expect(puts()[1]).toEqual({ ...puts()[0], confirmRemoval: true });
});

it('keeps edits after a stale save until the merchant discards them', async () => {
  const user = await open(sized());
  await retype(user, 'SKU for S', 'MINE');
  fetchMock.mockReturnValueOnce(reply(409, { success: false, error: 'Changed elsewhere.', code: 'STALE' }));
  await user.click(save());

  expect(await screen.findByText('Changed elsewhere.')).toBeInTheDocument();
  expect(screen.getByLabelText('SKU for S')).toHaveValue('MINE');
  fetchMock.mockReturnValueOnce(ok(sized()));
  await user.click(screen.getByRole('button', { name: 'Discard my edits and reload' }));
  await waitFor(() => expect(screen.getByLabelText('SKU for S')).toHaveValue('TEE-1'));
});

it('marks a SKU another product has', async () => {
  const user = await open(sized());
  await retype(user, 'SKU for M', 'MUG');
  fetchMock.mockReturnValueOnce(
    reply(409, { success: false, error: 'Already used by another product: MUG (Mug).', code: 'SKU_TAKEN' })
  );
  await user.click(save());
  expect(await screen.findByText(/M: Another product uses this SKU/)).toBeInTheDocument();
});

it('chooses an image from the product uploads', async () => {
  const user = await open(sized());
  await user.click(screen.getByRole('button', { name: 'Choose image for M' }));
  await user.click(await screen.findByRole('button', { name: 'Use product image 1' }));
  fetchMock.mockReturnValueOnce(ok(sized()));
  await user.click(save());
  await waitFor(() => expect(puts()[0].variants[1].imageMediaId).toBe(IMAGE));
});

it('draws one page of 2,048 and bulk edits every match', async () => {
  const user = await open(sized(Array.from({ length: 2048 }, (_, i) => `n${i}`)));
  const table = screen.getByRole('table', { name: 'Variants' });
  expect(within(table).getAllByRole('row')).toHaveLength(51);

  await user.click(screen.getByRole('button', { name: 'Select all 2,048 matching' }));
  await user.type(screen.getByLabelText('Set to'), '12.50');
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(screen.getByLabelText('Price for n0')).toHaveValue('12.50');

  fetchMock.mockReturnValueOnce(ok(sized()));
  await user.click(save());
  await waitFor(() => expect(puts()).toHaveLength(1));
  expect(puts()[0].variants).toHaveLength(2048);
  expect(puts()[0].variants.every((v: { priceCents: number }) => v.priceCents === 1250)).toBe(true);
}, 60000);

it('filters by option value and text', async () => {
  const user = await open(sized(['S', 'M', 'L']));
  await user.selectOptions(screen.getByLabelText('Filter by Size'), 'M');
  expect(screen.getByLabelText('SKU for M')).toBeInTheDocument();
  expect(screen.queryByLabelText('SKU for S')).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Filter by Size'), 'All');
  await user.type(screen.getByLabelText('Find variants'), 'tee-3');
  expect(screen.getByLabelText('SKU for L')).toBeInTheDocument();
  expect(screen.queryByLabelText('SKU for M')).not.toBeInTheDocument();
});
