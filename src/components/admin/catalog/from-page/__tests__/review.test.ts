import { pageDraftSchema } from '@/lib/catalog/page-import/draft-schema';
import type { PagePreview, ProductPage } from '@/lib/catalog/page-import/types';

import {
  applyPagePrice, describePrice, priceIsUsable, reviewProblem, startReview, toDraft, variantMoney, type Review,
} from '../review';

const IMAGE = (n: number): string => `https://cdn.example/${n}.jpg`;
const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const preview = (over: Partial<ProductPage> = {}): PagePreview => ({
  storeCurrency: 'USD',
  existing: null,
  page: {
    url: 'https://supplier.example/cap', name: 'Trail Cap', description: 'Light cap.', vendor: 'Northwind',
    sku: 'CAP-1', barcode: '', productType: 'Hats', weight: null,
    price: { minCents: 2400, maxCents: 2400, currency: 'USD' },
    images: [{ url: IMAGE(1), main: true }, { url: IMAGE(2), main: false }],
    options: [], variants: [], sources: {}, warnings: [], ...over,
  },
});
const sized = (prices: (number | null)[]): PagePreview =>
  preview({
    price: { minCents: 2000, maxCents: 3000, currency: 'USD' },
    options: [{ name: 'Option 1', values: prices.map((_, at) => `Size ${at}`) }],
    variants: prices.map((priceCents, at) => ({
      options: [`Size ${at}`], sku: `V-${at}`, barcode: null, priceCents, imageUrl: at === 0 ? IMAGE(1) : IMAGE(2),
    })),
  });
const draftOf = (source: PagePreview, review: Review, ids = new Map<string, string>()) =>
  pageDraftSchema.parse(toDraft(review, source.page.options, ids));

it('starts with no price, and only the product’s own photos picked', () => {
  const source = preview();
  const review = startReview(source);
  expect(review.imageUrls).toEqual([IMAGE(1)]);
  expect(draftOf(source, review)).toMatchObject({ priceCents: null, costCents: null });
});

it('starts with no more images than a product can have', () => {
  const images = Array.from({ length: 14 }, (_, at) => ({ url: IMAGE(at), main: true }));
  expect(startReview(preview({ images })).imageUrls).toHaveLength(10);
});

describe('the price on the page', () => {
  const page = { minCents: 2400, maxCents: 2400, currency: 'USD' };

  it('goes where the merchant says, and moves when they change their mind', () => {
    const source = preview();
    const cost = applyPagePrice(startReview(source), 'cost', page);
    expect(draftOf(source, cost)).toMatchObject({ priceCents: null, costCents: 2400 });
    const price = applyPagePrice(cost, 'price', page);
    expect(draftOf(source, price)).toMatchObject({ priceCents: 2400, costCents: null });
    expect(draftOf(source, applyPagePrice(price, 'none', page))).toMatchObject({ priceCents: null, costCents: null });
  });

  it('never overwrites an amount that was typed', () => {
    const typed = { ...applyPagePrice(startReview(preview()), 'cost', page), cost: 11.5 };
    expect(applyPagePrice(typed, 'price', page)).toMatchObject({ cost: 11.5, price: 24 });
  });

  it('stays with each variant when they differ, and the box fills the gaps', () => {
    const source = sized([2000, 3000, null]);
    const review = { ...applyPagePrice(startReview(source), 'cost', source.page.price!), price: 49.99, cost: 25 };
    expect(review.variants.map((variant) => variantMoney(review, variant))).toEqual([
      { priceCents: 4999, costCents: 2000 }, { priceCents: 4999, costCents: 3000 }, { priceCents: 4999, costCents: 2500 },
    ]);
  });

  it('is not used in another currency', () => {
    expect(priceIsUsable({ ...page, currency: 'EUR' }, 'USD')).toBe(false);
    expect(priceIsUsable({ ...page, currency: null }, 'USD')).toBe(true);
    expect(priceIsUsable(null, 'USD')).toBe(false);
  });

  it('is written as a range when it is one', () => {
    expect(describePrice({ minCents: 1000, maxCents: 2050, currency: 'USD' })).toBe('$10.00 to $20.50');
    expect(describePrice({ minCents: 1000, maxCents: 1000, currency: null })).toBe('10.00');
  });
});

describe('what is sent', () => {
  it('has only the picked variants, and only the values they use', () => {
    const source = sized([2000, 2000, 2000]);
    const review = startReview(source);
    review.variants[1].included = false;
    review.optionNames = ['Size'];
    const draft = draftOf(source, review, new Map([[IMAGE(1), ID(1)], [IMAGE(2), ID(2)]]));
    expect(draft.options).toEqual([{ name: 'Size', values: ['Size 0', 'Size 2'] }]);
    // The second image was never picked, so the variant that shows it has none.
    expect(draft.variants.map(({ sku, imageId }) => [sku, imageId])).toEqual([['V-0', ID(1)], ['V-2', null]]);
    expect(draft).toMatchObject({ sku: '', imageIds: [ID(1)] });
  });

  it('has no variants when the options are turned off', () => {
    const source = sized([2000, 2000]);
    const draft = draftOf(source, { ...startReview(source), useOptions: false, sku: 'CAP-1' });
    expect(draft).toMatchObject({ options: [], variants: [], sku: 'CAP-1' });
  });

  it('lists a photo once when two addresses hold the same one', () => {
    const source = preview();
    const review = { ...startReview(source), imageUrls: [IMAGE(1), IMAGE(2)] };
    expect(draftOf(source, review, new Map([[IMAGE(1), ID(1)], [IMAGE(2), ID(1)]])).imageIds).toEqual([ID(1)]);
  });
});

it('says what stops a save', () => {
  const review = startReview(sized([2000, 2000]));
  expect(reviewProblem(review)).toBeNull();
  expect(reviewProblem({ ...review, name: ' ' })).toMatch(/name/);
  expect(reviewProblem({ ...review, optionNames: [''] })).toMatch(/option/);
  const none = { ...review, variants: review.variants.map((variant) => ({ ...variant, included: false })) };
  expect(reviewProblem(none)).toMatch(/at least one variant/);
  expect(reviewProblem({ ...none, useOptions: false })).toBeNull();
});
