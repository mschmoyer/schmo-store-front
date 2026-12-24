import { findProduct, parseJsonLd, parsePriceCents, readFacts, type ProductFacts } from '../schema-org';
import { MAX_PAGE_VARIANTS } from '../types';

const PAGE = new URL('https://shop.example/products/cap');
const read = (...roots: unknown[]): ProductFacts => readFacts(findProduct(roots, [PAGE])!);
const offer = (price: unknown, currency = 'USD', more: object = {}) => ({
  '@type': 'Offer', price, priceCurrency: currency, ...more,
});

describe('parsePriceCents', () => {
  it.each([
    [24, 2400], [19.99, 1999], ['24', 2400], ['$1,299.00', 129_900], ['1.299,00 €', 129_900], ['1 299,50 kr', 129_950],
    ["CHF 1'299.00", 129_900], ['12,5', 1250], ['1,299', 129_900], ['1.299.000,00', null],
    ['€24', 2400], ['24.', 2400],
  ])('reads %p', (value, cents) => {
    expect(parsePriceCents(value)).toBe(cents);
  });

  it.each([
    '$10 - $20', '1.299', 'Call us', '', '0', '-', 0, -5, Number.NaN, Number.POSITIVE_INFINITY, null, {}, [24], 1e12,
  ])('leaves %p blank instead of guessing', (value) => {
    expect(parsePriceCents(value)).toBeNull();
  });
});

describe('parseJsonLd', () => {
  it('reads what shops really publish and skips what is broken', () => {
    expect(
      parseJsonLd(['{"a":1}', '<!-- {"b":2} -->', '/*<![CDATA[*/{"c":3}/*]]>*/', '{"d":"line\nbreak"};', '{broken'])
    ).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }, { d: 'line break' }]);
  });
});

describe('findProduct', () => {
  it('finds one inside a graph, whatever the type is written as', () => {
    for (const type of ['Product', 'http://schema.org/Product', 'schema:Product', ['Thing', 'Product']]) {
      expect(read({ '@graph': [{ '@type': 'WebPage' }, { '@type': type, name: 'Cap' }] }).name).toBe('Cap');
    }
  });

  it('prefers the one this page is about', () => {
    const found = findProduct(
      [
        { '@type': 'Product', name: 'Hat', url: 'https://shop.example/products/hat', offers: offer(1) },
        { '@type': 'Product', name: 'Cap', url: '/products/cap/', offers: offer(2) },
      ],
      [PAGE]
    )!;
    expect(found.node.name).toBe('Cap');
    expect(found.ambiguous).toBe(false);
  });

  it('says when it had to pick', () => {
    const products = ['Hat', 'Cap'].map((name) => ({ '@type': 'Product', name, offers: offer(1) }));
    expect(findProduct(products, [PAGE])!.ambiguous).toBe(true);
  });

  it('does not take a product from a list or a carousel', () => {
    const list = { '@type': 'ItemList', itemListElement: [{ item: { '@type': 'Product', name: 'Hat' } }] };
    expect(findProduct([list, { '@type': 'Organization', name: 'Shop' }], [PAGE])).toBeNull();
  });

  it('survives an object that refers to itself', () => {
    const group = { '@id': '#g', '@type': 'ProductGroup', name: 'Cap', hasVariant: [{ '@id': '#g' }, { '@id': '#g' }] };
    expect(read(group).name).toBe('Cap');
  });
});

describe('readFacts', () => {
  it('reads a plain product', () => {
    expect(
      read({
        '@type': 'Product', name: 'Trail Cap', description: 'A cap.', brand: { '@type': 'Brand', name: 'Northwind' },
        sku: 'CAP-1', gtin13: '4006381333931', category: 'Clothing > Hats', image: [{ url: '/a.jpg' }, '/b.jpg'],
        weight: { value: 3, unitCode: 'ONZ' }, offers: offer('24.00', 'usd'),
      })
    ).toMatchObject({
      name: 'Trail Cap', vendor: 'Northwind', sku: 'CAP-1', barcode: '4006381333931', productType: 'Hats',
      images: ['/a.jpg', '/b.jpg'], weight: { value: 3, unit: 'oz' },
      price: { minCents: 2400, maxCents: 2400, currency: 'USD' }, options: [], variantNote: null,
    });
  });

  it('copes with every property being the wrong type', () => {
    const wrong = [null, 5, true, [], {}, [[]], [null], { '@value': {} }];
    for (const value of wrong) {
      const node = Object.fromEntries(
        ['name', 'description', 'brand', 'sku', 'gtin', 'category', 'weight', 'image', 'offers', 'hasVariant', 'variesBy',
          'isVariantOf', 'url', '@id'].map((key) => [key, value])
      );
      expect(() => read({ '@type': 'Product', ...node })).not.toThrow();
    }
  });

  it.each([['4006381333932', ''], ['0000000000000', ''], ['ABC', ''], ['036000291452', '036000291452']])(
    'takes barcode %s as %p, because a wrong one is a mis-pick',
    (gtin, expected) => {
      expect(read({ '@type': 'Product', name: 'Cap', gtin }).barcode).toBe(expected);
    }
  );

  it('does not take a placeholder for a brand', () => {
    expect(read({ '@type': 'Product', name: 'Cap', brand: 'Unspecified', manufacturer: 'Northwind' }).vendor).toBe('Northwind');
    expect(read({ '@type': 'Product', name: 'Cap', brand: { name: 'N/A' } }).vendor).toBe('');
  });

  it('ignores the price it used to be, and never mixes currencies', () => {
    const priceSpecification = [
      { price: '40', priceCurrency: 'USD', priceType: 'https://schema.org/StrikethroughPrice' },
      { price: '24', priceCurrency: 'USD' },
    ];
    expect(read({ '@type': 'Product', name: 'Cap', offers: { priceSpecification } }).price).toEqual({
      minCents: 2400, maxCents: 2400, currency: 'USD',
    });
    expect(read({ '@type': 'Product', name: 'Cap', offers: [offer(24), offer(30), offer(9, 'EUR')] }).price).toEqual({
      minCents: 2400, maxCents: 3000, currency: 'USD',
    });
  });

  it('reads an aggregate offer as a range', () => {
    const offers = { '@type': 'AggregateOffer', lowPrice: 10, highPrice: '20', priceCurrency: 'GBP' };
    expect(read({ '@type': 'Product', name: 'Cap', offers }).price).toEqual({ minCents: 1000, maxCents: 2000, currency: 'GBP' });
  });
});

describe('variants', () => {
  const shirt = (name: string, over: object = {}) => ({ '@type': 'Product', name, offers: offer(20), ...over });
  const group = (hasVariant: unknown[], over: object = {}) => ({ '@type': 'ProductGroup', name: 'Shirt', hasVariant, ...over });

  it('reads options from the properties that tell them apart', () => {
    const facts = read(
      group([
        shirt('a', { size: 'S', color: 'Red', sku: 'S-R', image: '/r.jpg' }),
        shirt('b', { size: 'M', color: 'red', sku: 'M-R', offers: offer(22) }),
      ], { variesBy: ['https://schema.org/size', 'https://schema.org/color'] })
    );
    // Color never changes, so it is not a choice.
    expect(facts.options).toEqual([{ name: 'Size', values: ['S', 'M'] }]);
    expect(facts.variants).toEqual([
      { options: ['S'], sku: 'S-R', barcode: null, priceCents: 2000, imageUrl: '/r.jpg' },
      { options: ['M'], sku: 'M-R', barcode: null, priceCents: 2200, imageUrl: null },
    ]);
    expect(facts.sku).toBe('');
    expect(facts.price).toEqual({ minCents: 2000, maxCents: 2200, currency: 'USD' });
  });

  it('reads them from Shopify names, and asks what they are called', () => {
    const facts = read(group([shirt('Shirt - Red / S'), shirt('Shirt - Red / M'), shirt('Shirt - Blue / S')]));
    expect(facts.options).toEqual([
      { name: 'Option 1', values: ['Red', 'Blue'] },
      { name: 'Option 2', values: ['S', 'M'] },
    ]);
    expect(facts.variantNote).toMatch(/name/);
  });

  it('follows a single variant to the group it belongs to', () => {
    const facts = read(
      { '@type': 'Product', name: 'Shirt S', url: PAGE.href, isVariantOf: { '@id': '#g' } },
      { '@id': '#g', ...group([shirt('a', { size: 'S' }), shirt('b', { size: 'M' })]) }
    );
    expect(facts.name).toBe('Shirt');
    expect(facts.variants).toHaveLength(2);
  });

  it.each([
    ['two look the same', [shirt('Shirt - S'), shirt('Shirt - S')]],
    ['the names follow no pattern', [shirt('One'), shirt('Two')]],
    ['there are more than anyone could review', Array.from({ length: MAX_PAGE_VARIANTS + 1 }, (_, i) => shirt(`Shirt - ${i}`))],
  ])('brings over none, and says so, when %s', (_why, variants) => {
    const facts = read(group(variants));
    expect(facts.options).toEqual([]);
    expect(facts.variants).toEqual([]);
    expect(facts.variantNote).toMatch(/version/);
  });
});
