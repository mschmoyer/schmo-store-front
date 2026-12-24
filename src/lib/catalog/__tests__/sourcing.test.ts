import { MAX_SOURCING_URL, openableSourcing, parseSourcingUrl, requireSourcingUrl, resolveSourcing } from '../sourcing';

describe('parseSourcingUrl', () => {
  it.each([
    ['https://printify.com/app/products/123?x=1#mockups', 'https://printify.com/app/products/123?x=1#mockups'],
    ['  printify.com/app/products/123 ', 'https://printify.com/app/products/123'],
    ['HTTPS://Printify.com', 'https://printify.com/'],
  ])('stores %s as %s', (typed, url) => {
    expect(parseSourcingUrl(typed)).toEqual({ url });
  });

  it.each(['', '   '])('reads %j as cleared', (typed) => {
    expect(parseSourcingUrl(typed)).toEqual({ url: null });
  });

  it.each([
    'javascript:alert(1)', 'java\nscript:alert(1)', 'JAVASCRIPT:alert(1)//https://a.com', 'data:text/html,x',
    'http://printify.com/x', 'ftp://printify.com', '//', 'not a link', 'https://', 'localhost', 'https://localhost/x',
    'https://me:secret@printify.com/', 'https://me@printify.com/',
    `https://a.com/${'x'.repeat(MAX_SOURCING_URL)}`,
  ])('refuses %s', (typed) => {
    expect(parseSourcingUrl(typed).error).toEqual(expect.any(String));
  });
});

it('refuses a body value that is not text', () => {
  expect(requireSourcingUrl(undefined)).toBeNull();
  expect(() => requireSourcingUrl({ href: 'https://a.com' })).toThrow('must be text');
});

it('will not open a stored link that is unsafe', () => {
  expect(openableSourcing('javascript:alert(1)')).toBeNull();
  expect(openableSourcing(null)).toBeNull();
  expect(openableSourcing('https://www.printify.com/a')).toEqual({
    href: 'https://www.printify.com/a', host: 'printify.com',
  });
});

it('prefers the variant, then the product, then nothing', () => {
  expect(resolveSourcing('https://v.com/', 'https://p.com/')).toEqual({ url: 'https://v.com/', source: 'variant' });
  expect(resolveSourcing(null, 'https://p.com/')).toEqual({ url: 'https://p.com/', source: 'product' });
  expect(resolveSourcing(null, null)).toEqual({ url: null, source: null });
});
