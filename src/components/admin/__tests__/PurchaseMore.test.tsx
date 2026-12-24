import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';

import { OrderLineSourcing, PurchaseMoreButton } from '../PurchaseMore';

const LINK = 'https://printify.com/app/products/123';
const show = (node: React.ReactNode) => render(<MantineProvider env="test">{node}</MantineProvider>);

function expectSafe(link: HTMLElement, href: string) {
  expect(link).toHaveAttribute('href', href);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
}

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener: jest.fn(),
    removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

describe('OrderLineSourcing', () => {
  it('names the supplier and opens its page in a new tab', () => {
    show(<OrderLineSourcing productId="p1" name="Tee, XL" url={LINK} supplierName="Printify" />);
    expectSafe(screen.getByRole('link', { name: 'Purchase more Tee, XL on printify.com (opens in a new tab)' }), LINK);
    expect(screen.getByText('Printify · printify.com')).toBeInTheDocument();
  });

  it.each([null, 'javascript:alert(1)'])('offers to add a link when it holds %s', (url) => {
    show(<OrderLineSourcing productId="p1" name="Tee" url={url} supplierName={null} />);
    expect(screen.getByRole('link', { name: 'Add sourcing link for Tee' }))
      .toHaveAttribute('href', '/admin/products/p1#sourcing');
  });

  it('says when the variant sold is gone', () => {
    show(<OrderLineSourcing productId="p1" name="Tee" url={LINK} supplierName={null} variantRemoved />);
    expect(screen.getByText(/This variant was removed/)).toBeInTheDocument();
  });
});

describe('PurchaseMoreButton', () => {
  const xl = { id: 'v2', title: 'XL', sourcing_url: 'https://printify.com/app/products/xl' };

  it('opens the only link directly', () => {
    show(<PurchaseMoreButton url={LINK} variants={[]} supplierName={null} onAdd={jest.fn()} />);
    expectSafe(screen.getByRole('link', { name: /Purchase more on printify.com/ }), LINK);
  });

  it('asks which when variants have their own', async () => {
    show(<PurchaseMoreButton url={LINK} variants={[xl]} supplierName="Printify" onAdd={jest.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Purchase more' }));
    expectSafe(await screen.findByRole('menuitem', { name: /XL/ }), xl.sourcing_url);
    expectSafe(screen.getByRole('menuitem', { name: /Any other variant/ }), LINK);
  });

  it('names the variant when it is the only one with a link', async () => {
    show(<PurchaseMoreButton url={null} variants={[xl]} supplierName={null} onAdd={jest.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Purchase more' }));
    expect(await screen.findAllByRole('menuitem')).toHaveLength(1);
  });

  it('leads to the field when there is none', async () => {
    const onAdd = jest.fn();
    show(<PurchaseMoreButton url={null} variants={[]} supplierName={null} onAdd={onAdd} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add sourcing link' }));
    expect(onAdd).toHaveBeenCalled();
  });
});
