/** What the phone header, the section picker and the problem list say, and where they lead. */

import React from 'react';
import Link from 'next/link';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AttentionList } from '../AttentionList';
import { priceLabel, sectionStatuses, stockWords, type ProductFacts } from '../productSummary';
import { attentionTab } from '../productTabs';
import { useUnsavedChangesWarning } from '../variants/useUnsavedChangesWarning';

const facts: ProductFacts = {
  stock_status: 'in_stock', available: 117, effective_price: 64, price_max: 70, has_options: false,
  variant_count: 0, needs_attention: [], gallery_images: ['a.jpg'], featured_image_url: 'a.jpg',
  sales_data: { units_30d: 0 },
};

it('says "From" only where variants differ in price', () => {
  expect(priceLabel(facts)).toBe('$64.00');
  expect(priceLabel({ ...facts, has_options: true })).toBe('From $64.00');
  expect(priceLabel({ ...facts, has_options: true, price_max: 64 })).toBe('$64.00');
});

it('puts stock in words', () => {
  expect(stockWords(facts)).toBe('117 available');
  expect(stockWords({ ...facts, stock_status: 'low_stock', available: 4 })).toBe('Only 4 available');
  expect(stockWords({ ...facts, stock_status: 'low_stock', has_options: true })).toBe('Some variants low');
  expect(stockWords({ ...facts, stock_status: 'out_of_stock' })).toBe('Out of stock');
  expect(stockWords({ ...facts, stock_status: 'not_tracked' })).toBe('Stock not tracked');
});

it('sends price and stock problems to Variants on a product with options', () => {
  for (const issue of ['no_price', 'no_cost', 'negative_margin']) {
    expect([attentionTab(issue, false), attentionTab(issue, true)]).toEqual(['pricing', 'variants']);
  }
  expect([attentionTab('out_of_stock', false), attentionTab('out_of_stock', true)]).toEqual(['stock', 'variants']);
  expect(['no_image', 'no_description', 'no_category', 'no_seo'].map((i) => attentionTab(i, true)))
    .toEqual(['images', 'details', 'details', 'seo']);
});

it('warns beside a section with a problem and gives a fact beside the rest', () => {
  const statuses = sectionStatuses({ ...facts, needs_attention: ['no_description', 'no_category'] }, null);
  expect(statuses.details).toEqual({ text: 'No description', warn: true });
  expect(statuses.images).toEqual({ text: '1 image' });
  expect(statuses.analytics).toEqual({ text: '0 sold in 30 days' });
});

it('opens the problem list and reports the one chosen', async () => {
  const onSelect = jest.fn();
  render(<AttentionList issues={['no_image', 'no_seo']} onSelect={onSelect} />);
  const toggle = screen.getByRole('button', { name: '2 things to fix' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'No image' }));
  expect(onSelect).toHaveBeenCalledWith('no_image');
});

it('asks only before a click that would lose the page', () => {
  function Page() {
    useUnsavedChangesWarning(true, 'Leave?');
    return (
      <>
        <Link href="/admin/products">Products</Link>
        <a href="/store/x" target="_blank" rel="noopener">Preview</a>
      </>
    );
  }
  const ask = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(<Page />);
  const click = (name: string, init: MouseEventInit = {}) =>
    screen.getByRole('link', { name }).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
  /* jsdom cannot navigate, and says so; stop it after the guard has had its turn. */
  const stop = (event: Event) => event.preventDefault();
  window.addEventListener('click', stop);
  click('Preview');
  click('Products', { ctrlKey: true });
  click('Products', { metaKey: true });
  expect(ask).not.toHaveBeenCalled();
  click('Products');
  expect(ask).toHaveBeenCalledTimes(1);
  window.removeEventListener('click', stop);
  ask.mockRestore();
});
