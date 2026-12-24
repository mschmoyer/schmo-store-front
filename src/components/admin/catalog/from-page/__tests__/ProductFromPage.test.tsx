import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';

import ProductFromPage from '@/app/admin/products/from-page/page';
import type { PagePreview, ProductPage } from '@/lib/catalog/page-import/types';

const API = '/api/admin/products/from-page';
const IMAGE = (n: number): string => `https://cdn.example/${n}.jpg`;
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const preview = (over: Partial<ProductPage> = {}, more: Partial<PagePreview> = {}): PagePreview => ({
  storeCurrency: 'USD',
  existing: null,
  page: {
    url: 'https://supplier.example/cap', name: 'Trail Cap', description: 'Light cap.', vendor: '', sku: 'CAP-1',
    barcode: '', productType: '', weight: null, price: { minCents: 2400, maxCents: 2400, currency: 'USD' },
    images: [1, 2, 3, 4, 5].map((n) => ({ url: IMAGE(n), main: n < 5 })),
    options: [], variants: [], sources: { name: 'data', description: 'tags' }, warnings: [], ...over,
  },
  ...more,
});

type Answer = { status: number; body: unknown };
const ok = (data: unknown, status = 200): Answer => ({ status, body: { success: true, data } });
const no = (status: number, error: string, code?: string): Answer => ({ status, body: { success: false, error, code } });

const fetchMock = global.fetch as unknown as ReturnType<typeof jest.fn>;
let answers: { preview: () => Answer; image: (url: string) => Answer; create: () => Answer };
const bodies = (path: string): Record<string, unknown>[] =>
  (fetchMock.mock.calls as [string, RequestInit?][])
    .filter(([url]) => url === `${API}${path}`)
    .map(([, init]) => JSON.parse(String(init?.body)));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: jest.fn(),
    removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

beforeEach(() => {
  answers = {
    preview: () => ok(preview()),
    image: (url) => ok({ id: ID(Number(/(\d)\.jpg/.exec(url)![1])) }, 201),
    create: () => ok({ product: { id: ID(99), name: 'Trail Cap' } }, 201),
  };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const { status, body } =
      url === `${API}/preview` ? answers.preview()
      : url === `${API}/image` ? answers.image(JSON.parse(String(init?.body)).url)
      : url === API ? answers.create()
      : { status: 200, body: { options: [] } };
    return { ok: status < 300, status, json: async () => body };
  });
});

async function open(link = 'https://supplier.example/cap') {
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <ProductFromPage />
    </MantineProvider>
  );
  await user.type(screen.getByLabelText(/Link to the product page/), link);
  await user.click(screen.getByRole('button', { name: 'Read page' }));
  return user;
}
const reviewing = () => screen.findByRole('heading', { name: 'Check the details' });
const notSaved = () => screen.findByRole('alert', { name: 'Not saved yet' });
const save = () => screen.getByRole('button', { name: 'Save draft' });

it('shows what was read, says how sure it is, and saves nothing by itself', async () => {
  await open();
  await reviewing();
  expect(screen.getByLabelText(/Product name/)).toHaveValue('Trail Cap');
  expect(screen.getByText('From the page’s product data.')).toBeInTheDocument();
  expect(screen.getByText('From the page’s preview text. Check it.')).toBeInTheDocument();
  expect(screen.getByText(/Nothing is saved yet/)).toBeInTheDocument();
  expect(bodies('/image')).toEqual([]);
  expect(bodies('')).toEqual([]);
});

it('sends what the merchant changed, not what the page said', async () => {
  const user = await open();
  await reviewing();
  await user.clear(screen.getByLabelText(/Product name/));
  await user.type(screen.getByLabelText(/Product name/), 'Ridge Cap');
  await user.click(screen.getByRole('radio', { name: 'What I pay for it' }));
  await user.type(screen.getByRole('textbox', { name: 'Price' }), '39');
  await user.click(screen.getByRole('button', { name: 'Image 2' }));
  await user.click(save());
  await waitFor(() => expect(bodies('')).toHaveLength(1));
  expect(bodies('')[0]).toMatchObject({
    name: 'Ridge Cap', sku: 'CAP-1', priceCents: 3900, costCents: 2400, imageIds: [ID(1), ID(3), ID(4)],
  });
  expect(JSON.stringify(bodies(''))).not.toContain('cdn.example');
});

describe('a site that says no', () => {
  it('leads to adding the product by hand, after one request', async () => {
    answers.preview = () => no(422, 'That site does not let automated tools read this page.');
    await open();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('That site does not let automated tools read this page.');
    expect(within(alert).getByRole('link', { name: 'Add it by hand' })).toHaveAttribute('href', '/admin/products/new');
    expect(screen.queryByRole('heading', { name: 'Check the details' })).not.toBeInTheDocument();
    expect(bodies('/preview')).toHaveLength(1);
  });

  it('is not asked for the rest of its images, and the product can still be saved', async () => {
    answers.image = () => no(422, 'That site does not let us copy its images.', 'SITE_REFUSED');
    const user = await open();
    await reviewing();
    await user.click(save());
    expect(await notSaved()).toHaveTextContent('4 images were unpicked');
    // Three were already on their way when the first answer came. The fourth was never sent.
    expect(bodies('/image')).toHaveLength(3);
    expect(bodies('')).toEqual([]);
    await user.click(save());
    await waitFor(() => expect(bodies('')).toHaveLength(1));
    expect(bodies('')[0].imageIds).toEqual([]);
    expect(bodies('/image')).toHaveLength(3);
  });
});

it('drops one bad image and does not copy the others twice', async () => {
  answers.image = (url) => (url === IMAGE(2) ? no(415, 'Not an image') : ok({ id: ID(Number(/(\d)\.jpg/.exec(url)![1])) }, 201));
  const user = await open();
  await reviewing();
  await user.click(save());
  expect(await notSaved()).toHaveTextContent('1 image could not be copied');
  await user.click(save());
  await waitFor(() => expect(bodies('')).toHaveLength(1));
  expect(bodies('')[0].imageIds).toEqual([ID(1), ID(3), ID(4)]);
  expect(bodies('/image')).toHaveLength(4);
});

it('keeps every picked image when the problem is not the image', async () => {
  answers.image = () => no(429, 'That is a lot at once. Try again in 5 minutes.');
  const user = await open();
  await reviewing();
  await user.click(save());
  expect(await notSaved()).toHaveTextContent('Try again in 5 minutes');
  expect(screen.getByText(/4 of 5 picked/)).toBeInTheDocument();
});

it('keeps the review when a SKU is taken', async () => {
  answers.create = () => no(409, 'SKU "CAP-1" is already used by another product');
  const user = await open();
  await reviewing();
  await user.click(save());
  expect(await notSaved()).toHaveTextContent('already used by another product');
  expect(screen.getByLabelText(/^SKU/)).toHaveValue('CAP-1');
});

it('does not offer a price in another currency', async () => {
  answers.preview = () => ok(preview({ price: { minCents: 2400, maxCents: 2400, currency: 'EUR' } }));
  await open();
  await reviewing();
  expect(screen.getByText(/€24.00.*sells in USD/)).toBeInTheDocument();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
});

it('shows warnings and a product that may be the same one', async () => {
  answers.preview = () => ok(preview({ warnings: ['Check each one.'] }, { existing: { id: ID(5), name: 'Old Cap' } }));
  await open();
  await reviewing();
  expect(screen.getByText('Check each one.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Old Cap' })).toHaveAttribute('href', `/admin/products/${ID(5)}`);
});

it('lets options be renamed and variants left out', async () => {
  answers.preview = () =>
    ok(
      preview({
        images: [],
        options: [{ name: 'Option 1', values: ['S', 'M'] }],
        variants: ['S', 'M'].map((size) => ({ options: [size], sku: `CAP-${size}`, barcode: null, priceCents: 2400, imageUrl: null })),
      })
    );
  const user = await open();
  await reviewing();
  await user.clear(screen.getByLabelText('Option 1'));
  await user.type(screen.getByLabelText('Option 1'), 'Size');
  await user.click(screen.getByRole('checkbox', { name: 'S' }));
  await user.clear(screen.getByLabelText('SKU for M'));
  await user.type(screen.getByLabelText('SKU for M'), 'MINE-M');
  await user.click(save());
  await waitFor(() => expect(bodies('')).toHaveLength(1));
  expect(bodies('')[0]).toMatchObject({
    options: [{ name: 'Size', values: ['M'] }], variants: [{ options: ['M'], sku: 'MINE-M' }],
  });
});

it('never renders page text as markup', async () => {
  answers.preview = () => ok(preview({ name: '<img src=x onerror=alert(1)>', warnings: ['<b>bold</b>'] }));
  await open();
  await reviewing();
  expect(document.querySelector('img[src="x"]')).toBeNull();
  expect(screen.getByText('<b>bold</b>')).toBeInTheDocument();
  for (const picture of document.querySelectorAll('img')) {
    expect(picture).toHaveAttribute('referrerpolicy', 'no-referrer');
  }
});
