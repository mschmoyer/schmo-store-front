import { expect, test } from '@playwright/test';

/**
 * What an app sees when somebody shares a link to a store.
 *
 * Read from the HTML and not the DOM: apps that draw link previews do not run scripts.
 */

/** @returns The page's tags by name, from the HTML as sent. */
async function readTags(request, path) {
  const response = await request.get(path);
  const html = await response.text();
  return Object.fromEntries(
    [...html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g)].map(([, name, value]) => [
      name,
      value.replace(/&amp;/g, '&'),
    ])
  );
}

/** @returns Width and height from a JPEG's frame header. */
function jpegSize(bytes) {
  for (let at = 2; at < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    }
  }
  return null;
}

const PAGES = [
  ['a store', '/store/demo-electronics', 'Basecamp Audio'],
  ['a listing', '/store/demo-electronics/products', 'All products'],
  ['a product', '/store/demo-electronics/product/aviator-headphones-onyx', 'Aviator'],
  ['a journal', '/blog/artisan-craft', 'Fernwood Goods'],
  ['a post', '/blog/artisan-craft/caring-for-handmade-ceramics', 'Handmade Ceramics'],
];

for (const [name, path, title] of PAGES) {
  test(`sharing ${name} shows its own words and picture`, async ({ request }) => {
    const tags = await readTags(request, path);
    for (const site of ['og', 'twitter']) {
      expect(tags[`${site}:title`]).toContain(title);
      expect(tags[`${site}:description`]).toBeTruthy();
      expect(tags[`${site}:image`]).toBe(tags['og:image']);
    }
    expect(JSON.stringify(tags['og:title'] + tags['twitter:description'])).not.toContain('ShipStation');
    expect(tags['twitter:card']).toBe('summary_large_image');

    const image = new URL(tags['og:image']);
    // robots.txt closes /api, and X does not fetch a picture from there.
    expect(image.pathname).not.toMatch(/^\/api\//);
    const response = await request.get(image.pathname + image.search, { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('image/jpeg');
    const bytes = await response.body();
    expect(jpegSize(bytes)).toEqual({ width: 1200, height: 630 });
    // WhatsApp leaves out anything much larger.
    expect(bytes.length).toBeLessThan(300_000);
  });
}

test('a store that does not exist has no picture', async ({ request }) => {
  const response = await request.get('/store/no-such-store/social-image');
  expect(response.status()).toBe(404);
});
