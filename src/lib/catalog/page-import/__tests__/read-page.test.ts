/**
 * @jest-environment node
 */

import { decodePage, readProductPage } from '../read-page';

const URL_ = new URL('https://www.northwind.example/products/trail-cap');
const read = (html: string, url = URL_) => readProductPage(html, url);
const ld = (value: unknown): string => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const CAP = {
  '@type': 'Product', name: 'Trail Cap', description: 'Light cap.', sku: 'CAP-1',
  image: ['https://cdn.example/cap.jpg'], offers: { price: '24.00', priceCurrency: 'USD' },
};

describe('where each field comes from', () => {
  it('prefers published data, and says so', () => {
    const page = read(
      `<title>Buy caps | Northwind</title><meta property="og:title" content="Best cap ever"><h1>Hello</h1>${ld(CAP)}`
    );
    expect(page).toMatchObject({
      name: 'Trail Cap', sku: 'CAP-1', price: { minCents: 2400, currency: 'USD' }, warnings: [],
      images: [{ url: 'https://cdn.example/cap.jpg', main: true }],
    });
    expect(page.sources).toMatchObject({ name: 'data', description: 'data', sku: 'data' });
  });

  it('fills what the data leaves out from preview tags', () => {
    const page = read(
      `${ld({ '@type': 'Product', name: 'Trail Cap' })}<meta property="og:description" content="Light.">
       <meta property="product:brand" content="Northwind"><meta property="product:price:amount" content="24.00">
       <meta property="product:price:currency" content="USD"><meta property="og:image" content="/cap.jpg">`
    );
    expect(page).toMatchObject({
      description: 'Light.', vendor: 'Northwind', price: { minCents: 2400, maxCents: 2400, currency: 'USD' },
      images: [{ url: 'https://www.northwind.example/cap.jpg', main: true }],
    });
    expect(page.sources).toMatchObject({ name: 'data', description: 'tags', vendor: 'tags' });
  });

  it('reads microdata', () => {
    const page = read(
      `<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Trail Cap</h1>
       <img itemprop="image" src="/cap.jpg"><span itemprop="sku">CAP-1</span>
       <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
       <meta itemprop="priceCurrency" content="USD"><span itemprop="price" content="24.00">$24</span></div></div>`
    );
    expect(page).toMatchObject({ name: 'Trail Cap', sku: 'CAP-1', price: { minCents: 2400 } });
    expect(page.sources.name).toBe('data');
  });

  it('falls back to the page itself, without the shop’s name, and warns', () => {
    const page = read('<title>Trail Cap | Northwind</title><img src="/photos/cap.jpg">');
    expect(page.name).toBe('Trail Cap');
    expect(page.sources.name).toBe('text');
    expect(page.images).toEqual([{ url: 'https://www.northwind.example/photos/cap.jpg', main: false }]);
    expect(page.warnings[0]).toMatch(/Check each one/);
  });
});

describe('what the merchant is told', () => {
  it('that a description may carry the other shop’s promises', () => {
    for (const promise of ['Free shipping on this cap', '30-day returns', '2 year warranty', 'Ships within 3 days']) {
      expect(read(ld({ ...CAP, description: promise })).warnings.join()).toMatch(/other shop’s terms/);
    }
  });

  it('that the page lists several products', () => {
    expect(read(ld([CAP, { ...CAP, name: 'Sun Hat' }])).warnings.join()).toMatch(/several products/);
  });

  it('that there are no images', () => {
    expect(read(ld({ ...CAP, image: [] })).warnings.join()).toMatch(/no images/);
  });
});

describe('a page that is not a product', () => {
  it.each([
    ['a robot check', '<title>Just a moment...</title><h1>shop.example</h1>', URL_, /automated tools/],
    ['a sign-in page by its title', '<title>Log in - Northwind</title><h1>Welcome back</h1>', URL_, /sign-in/],
    ['a sign-in page by its address', '<title>Northwind</title><h1>Hi</h1>', new URL('https://x.example/account/login?to=1'), /sign-in/],
    ['a shop behind a password', '<title>Northwind</title><h1>Soon</h1>', new URL('https://x.example/password'), /sign-in/],
    ['an empty page', '', URL_, /could not find a product/],
    ['something that is not HTML', '\u0000\u0001\u0002', URL_, /could not find a product/],
  ])('refuses %s', (_what, html, url, message) => {
    expect(() => read(html, url)).toThrow(message);
  });

  it('does not mistake a product for one', () => {
    expect(read(`<title>Login Notebook</title>${ld({ ...CAP, name: 'Password Notebook' })}`).name).toBe('Password Notebook');
  });
});

it('reads on after a comment closed the way only browsers forgive', () => {
  expect(read(`<title>Cap</title><!-- header --!>${ld(CAP)}`)).toMatchObject({ name: 'Trail Cap', sku: 'CAP-1' });
});

describe('a hostile page', () => {
  it('cannot put markup in any field', () => {
    const bad = '<img src=x onerror=alert(1)>&lt;script&gt;alert(1)&lt;/script&gt;Cap';
    const page = read(
      ld({
        '@type': 'ProductGroup', name: bad, description: bad, brand: bad, sku: bad, category: bad,
        hasVariant: ['S', 'M'].map((size) => ({ '@type': 'Product', name: bad, size: `${size}${bad}`, sku: `${size}${bad}` })),
      }).replaceAll('</script>&', '&')
    );
    expect(page.variants).toHaveLength(2);
    expect(JSON.stringify({ ...page, images: [], url: '' })).not.toMatch(/<[a-z/!?]/i);
  });

  it('cannot offer an image from a private address or one that is not a photo', () => {
    const page = read(
      ld({
        ...CAP,
        image: [
          'http://169.254.169.254/latest/meta-data', 'https://127.0.0.1/a.jpg', 'https://localhost/a.jpg', 'javascript:alert(1)',
          'data:image/png;base64,AAAA', 'file:///etc/passwd', 'https://cdn.example:8443/a.jpg', 'https://u:p@cdn.example/a.jpg',
          'https://cdn.example/logo.svg', 'https://cdn.example/cap.jpg',
        ],
      })
    );
    expect(page.images.map(({ url }) => url)).toEqual(['https://cdn.example/cap.jpg']);
  });

  it('cannot move relative addresses to a private host with <base>', () => {
    const page = read(`<base href="https://10.0.0.5/">${ld({ ...CAP, image: '/cap.jpg' })}`);
    expect(page.images).toEqual([{ url: 'https://www.northwind.example/cap.jpg', main: true }]);
  });

  it('cannot reach an object’s prototype', () => {
    read(
      `${ld({ ...CAP, constructor: { name: 'x' } })}<script type="application/ld+json">{"@type":"Product","name":"Cap","__proto__":{"polluted":1}}</script>
       <div itemscope itemtype="Product"><b itemprop="__proto__ constructor toString">x</b></div>`
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.toString.call({})).toBe('[object Object]');
  });

  it.each([
    ['deep tags', `${'<div>'.repeat(300_000)}<h1>Cap</h1>`],
    ['nested items', '<div itemscope itemprop="offers" itemtype="Product">'.repeat(60_000)],
    ['nested values', `<div itemscope>${'<b itemprop="name">x'.repeat(100_000)}`],
    ['deep JSON', `<script type="application/ld+json">${'['.repeat(400_000)}</script>`],
    ['wide JSON', ld(Array.from({ length: 60_000 }, (_, i) => ({ '@type': 'Product', name: `Cap ${i}` })))],
    ['many images', '<img src="/a.jpg" srcset="/b.jpg 2x">'.repeat(60_000)],
    ['close tags', '</p>'.repeat(500_000)],
    ['open comments', '<!--'.repeat(500_000)],
  ])('cannot tie up the server with %s', (_what, html) => {
    const started = performance.now();
    try {
      read(html);
    } catch {
      // Finding nothing is fine. Taking for ever is not.
    }
    expect(performance.now() - started).toBeLessThan(4_000);
  });
});

it('shows one photo once, whatever size it was linked at', () => {
  const page = read(
    ld({
      ...CAP,
      image: ['https://cdn.example/cap_600x600.jpg?v=1', 'https://cdn.example/cap.jpg?width=1200', 'https://cdn.example/back.jpg'],
    })
  );
  expect(page.images).toHaveLength(2);
});

it('links each variant to its photo', () => {
  const page = read(
    ld({
      '@type': 'ProductGroup', name: 'Cap', image: 'https://cdn.example/a.jpg',
      hasVariant: [
        { '@type': 'Product', color: 'Red', image: 'https://cdn.example/red.jpg?width=100' },
        { '@type': 'Product', color: 'Blue', image: 'http://10.0.0.5/blue.jpg' },
      ],
    })
  );
  expect(page.variants.map(({ imageUrl }) => imageUrl)).toEqual(['https://cdn.example/red.jpg?width=100', null]);
});

describe('decodePage', () => {
  it('believes the header, then the page, then assumes UTF-8', () => {
    const latin = Buffer.from([0x43, 0x61, 0x66, 0xe9]);
    expect(decodePage(latin, 'text/html; charset=iso-8859-1')).toBe('Café');
    expect(decodePage(Buffer.concat([Buffer.from('<meta charset="latin1">'), latin]), 'text/html')).toContain('Café');
    expect(decodePage(Buffer.from('Café'), 'text/html; charset=nonsense')).toBe('Café');
  });
});
