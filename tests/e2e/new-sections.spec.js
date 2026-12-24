const { test, expect } = require('@playwright/test');
const sharp = require('sharp');

const { paintedContrast } = require('../fixtures/painted-contrast');

/**
 * Gallery, video, columns and comparison as a shopper meets them, and the phone images.
 *
 * Works on the `artisan-craft` demo shop: a page of its own, deleted afterwards, and the home draft,
 * which is put back.
 */

const OWNER = 'store.owner@example.com';
const SLUG = 'new-sections-e2e';
const WIDTHS = [320, 390, 768, 1280];

test.describe.configure({ mode: 'default' });

/** Sign in as the owner of `artisan-craft` and return helpers for its API. */
async function merchant(page) {
  const origin = new URL(test.info().project.use.baseURL).origin;
  const headers = { Origin: origin };
  const login = await page.request.post('/api/auth/dev-login', { headers, data: { email: OWNER } });
  expect(login.status(), 'a 404 means the server was not started with `npm run dev:mock`').toBe(200);

  const send = async (method, path, data) => {
    const response = await page.request[method](path, { headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    const body = await response.json();
    return body.data ?? body;
  };

  const upload = async (background) => {
    const buffer = await sharp({ create: { width: 800, height: 600, channels: 3, background } }).png().toBuffer();
    const response = await page.request.post('/api/admin/media', {
      headers,
      multipart: { files: { name: 'e2e.png', mimeType: 'image/png', buffer } },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.text()).match(/\/api\/media\/[0-9a-f-]{36}/)[0];
  };

  return { send, upload, origin };
}

/** One of each, with enough words to wrap on a narrow phone. */
const sections = (image) => [
  {
    id: 'gallery-1',
    type: 'gallery',
    enabled: true,
    settings: {
      heading: 'Pictures',
      layout: 'strip',
      images: ['A green square', 'A second green square', 'A third green square'].map((alt) => ({ image, alt, caption: `${alt}, captioned` })),
    },
  },
  {
    id: 'video-1',
    type: 'video',
    enabled: true,
    settings: { heading: 'Moving pictures', videoUrl: 'https://youtu.be/dQw4w9WgXcQ', poster: image, caption: 'A short film' },
  },
  {
    id: 'columns-1',
    type: 'columns',
    enabled: true,
    settings: {
      heading: 'Three things',
      items: ['First', 'Second', 'Third'].map((title) => ({ image, alt: `${title} thing`, icon: 'IconLeaf', title, body: 'Some words about it, enough to wrap.', linkLabel: `More on the ${title.toLowerCase()}`, href: '/products' })),
    },
  },
  {
    id: 'comparison-1',
    type: 'comparison',
    enabled: true,
    settings: {
      heading: 'Side by side',
      caption: 'Four sizes compared',
      columns: ['Small', 'Medium', 'Large', 'Enormous'].map((name) => ({ name, highlight: name === 'Medium' })),
      rows: [
        { label: 'Dishwasher safe', cell1: 'yes', cell2: 'yes', cell3: 'no', cell4: 'no' },
        { label: 'Volume', cell1: '90 ml', cell2: '350 ml', cell3: '600 ml', cell4: '1200 ml' },
      ],
    },
  },
];

const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** @type {{ theme: object, sections: object[] } | undefined} */
let original;
/** @type {string} */
let image;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: test.info().project.use.baseURL });
  const { send, upload, origin } = await merchant(page);
  original = await send('get', '/api/admin/storefront-theme');
  image = await upload('#2f6b4f');
  // A run that died may have left it behind.
  await page.request.delete(`/api/admin/pages/${SLUG}`, { headers: { Origin: origin } });
  await send('post', '/api/admin/pages', { slug: SLUG, title: 'New sections', sections: sections(image) });
  await send('post', `/api/admin/pages/${SLUG}/publish`, {});
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: test.info().project.use.baseURL });
  const { origin, send } = await merchant(page);
  await page.request.delete(`/api/admin/pages/${SLUG}`, { headers: { Origin: origin } });
  if (original) await send('put', '/api/admin/storefront-theme', { theme: original.theme, sections: original.sections });
  await page.close();
});

test('a published page reads properly and fits every width', async ({ page }) => {
  await page.goto(`/store/artisan-craft/pages/${SLUG}`);

  for (const name of ['Pictures', 'Moving pictures', 'Three things', 'Side by side']) {
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { level: 3 }).filter({ hasText: /^(First|Second|Third)$/ })).toHaveCount(3);
  await expect(page.getByAltText('A green square', { exact: true })).toBeVisible();
  await expect(page.getByAltText('First thing')).toBeVisible();

  const table = page.getByRole('table', { name: 'Four sizes compared' });
  await expect(table.getByRole('columnheader')).toHaveText(['Feature', 'Small', 'Medium', 'Large', 'Enormous']);
  await expect(table.getByRole('rowheader')).toHaveText(['Dishwasher safe', 'Volume']);
  await expect(table.getByRole('row', { name: /Dishwasher safe/ }).getByRole('cell')).toHaveText(['Yes', 'Yes', 'No', 'No']);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    expect(await overflow(page), `the page scrolls sideways at ${width}px`).toBeLessThanOrEqual(0);
  }

  // On a phone the table and the strip move, and the page does not.
  await page.setViewportSize({ width: 320, height: 800 });
  for (const name of ['Four sizes compared', 'Pictures']) {
    const region = page.getByRole('region', { name });
    await region.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate((node) => node.scrollLeft), { message: `${name} scrolls by keyboard` }).toBeGreaterThan(0);
  }
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('nothing is asked of the video host until the shopper presses play', async ({ page }) => {
  const origin = new URL(test.info().project.use.baseURL).origin;
  const outside = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && new URL(url).origin !== origin) outside.push(url);
  });
  // The real player is never fetched: the test must not depend on the internet.
  await page.route(/^https:\/\/([\w-]+\.)*(youtube(-nocookie)?\.com|ytimg\.com|vimeo\.com)\//, (route) => route.abort());

  const response = await page.goto(`/store/artisan-craft/pages/${SLUG}`);
  expect(response.headers()['content-security-policy']).toContain('https://www.youtube-nocookie.com');
  const play = page.getByRole('button', { name: 'Play on YouTube: A short film' });
  await play.scrollIntoViewIfNeeded();
  await page.waitForLoadState('networkidle');
  expect(outside.filter((url) => /youtube|ytimg|vimeo|google/.test(url))).toEqual([]);
  await expect(page.locator('iframe')).toHaveCount(0);

  // A request at all shows the security policy let the frame through.
  const asked = page.waitForRequest(/youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  await play.click();
  await asked;
  await expect(page.locator('iframe[title="A short film"]')).toBeVisible();
});

const LOOKS = [
  { name: 'a light look', theme: { preset: 'studio' } },
  { name: 'a dark look', theme: { preset: 'voltage' } },
];

for (const { name, theme } of LOOKS) {
  test(`every word is readable in ${name}`, async ({ page }) => {
    test.setTimeout(90_000);
    const { send } = await merchant(page);
    await send('put', '/api/admin/storefront-theme', { theme, sections: original.sections });
    const { previewToken } = await send('get', '/api/admin/storefront-theme');
    await page.goto(`/store/artisan-craft/pages/${SLUG}?preview=${previewToken}`);

    for (const selector of [
      '[data-section-id="gallery-1"] figcaption',
      '[data-section-id="video-1"] button span span',
      '[data-section-id="video-1"] figcaption',
      '[data-section-id="columns-1"] h3',
      '[data-section-id="columns-1"] p',
      '[data-section-id="columns-1"] a span',
      '[data-section-id="comparison-1"] caption',
      '[data-section-id="comparison-1"] thead th:nth-child(2)',
      '[data-section-id="comparison-1"] thead th:nth-child(3)',
      '[data-section-id="comparison-1"] tbody th',
      '[data-section-id="comparison-1"] tbody tr:nth-child(2) td',
    ]) {
      const target = page.locator(selector).first();
      await target.scrollIntoViewIfNeeded();
      // An underline is drawn in the ink too, so it would read as the ground.
      await target.evaluate((node) => node.closest('a')?.style.setProperty('text-decoration', 'none'));
      expect(await paintedContrast(page, target), selector).toBeGreaterThanOrEqual(4.45);
    }
  });
}

test('a phone and a computer each download only their own images', async ({ browser, page }) => {
  test.setTimeout(90_000);
  const { send, upload } = await merchant(page);
  const images = {
    heroWide: await upload('#203050'),
    heroPhone: await upload('#503020'),
    pageWide: await upload('#d8e8d0'),
    pagePhone: await upload('#e8d0d8'),
  };
  await send('put', '/api/admin/storefront-theme', {
    theme: { preset: 'studio', pageBackground: { image: images.pageWide, phoneImage: images.pagePhone, veil: 60 } },
    sections: [{ id: 'hero-1', type: 'hero', enabled: true, settings: { image: images.heroWide, phoneImage: images.heroPhone } }],
  });
  const { previewToken } = await send('get', '/api/admin/storefront-theme');
  const id = (url) => url.slice(url.lastIndexOf('/') + 1);

  for (const [device, width, wanted, unwanted] of [
    ['a phone', 390, ['heroPhone', 'pagePhone'], ['heroWide', 'pageWide']],
    ['a computer', 1280, ['heroWide', 'pageWide'], ['heroPhone', 'pagePhone']],
  ]) {
    // A fresh context, so nothing is already cached.
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width, height: 800 } });
    const visitor = await context.newPage();
    const asked = [];
    visitor.on('request', (request) => asked.push(decodeURIComponent(request.url())));
    await visitor.goto(`/store/artisan-craft?preview=${previewToken}`, { waitUntil: 'networkidle' });
    const downloaded = (key) => asked.some((url) => url.includes(id(images[key])));
    for (const key of wanted) expect(downloaded(key), `${device} downloads ${key}`).toBe(true);
    for (const key of unwanted) expect(downloaded(key), `${device} must not download ${key}`).toBe(false);
    await context.close();
  }
});
