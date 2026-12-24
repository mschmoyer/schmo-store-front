const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * From a link to a draft, in a real browser.
 *
 * Only the two calls that would leave this machine are answered here: reading the page and copying its
 * images. The route tests cover those against a local server. The images "copied" are real uploads to
 * the demo store, and the draft is saved by the real route.
 */

/** The dev server compiles a route on its first visit. */
const COLD_COMPILE = 60000;
const API = '**/api/admin/products/from-page';
const tag = randomUUID().slice(0, 8);
const NAME = `E2E Trail Cap ${tag}`;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/** A 1 by 1 PNG. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

const PAGE = {
  url: 'https://supplier.example/products/trail-cap', name: NAME, description: 'Light cap.\n\nWashes well.',
  vendor: 'Northwind', sku: '', barcode: '', productType: 'Hats', weight: { value: 3, unit: 'oz' },
  price: { minCents: 1050, maxCents: 1050, currency: 'USD' },
  images: [
    { url: 'https://cdn.supplier.example/cap.png', main: true },
    { url: 'https://cdn.supplier.example/other.png', main: false },
  ],
  options: [{ name: 'Option 1', values: ['Red', 'Blue'] }],
  variants: ['Red', 'Blue'].map((color) => ({
    options: [color], sku: `E2E-${tag}-${color}`, barcode: null, priceCents: 1050, imageUrl: null,
  })),
  sources: { name: 'data', description: 'tags', vendor: 'data', productType: 'data', weight: 'data' },
  warnings: ['This page does not name its options. Give each one a name such as Size.'],
};

const reply = (route, status, body) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.skip(!process.env.DATABASE_URL, 'Export DATABASE_URL to clean up the draft afterwards.');

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.route('https://cdn.supplier.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL })
  );
});

test.afterAll(async () => {
  await pool.query('DELETE FROM products WHERE name LIKE $1', [`%${tag}%`]);
  await pool.end();
});

test('a merchant reads a page, corrects it and saves a draft shoppers cannot see', async ({ page }) => {
  test.setTimeout(COLD_COMPILE * 3);
  await page.route(`${API}/preview`, (route) =>
    reply(route, 200, { success: true, data: { page: PAGE, storeCurrency: 'USD', existing: null } })
  );
  await page.route(`${API}/image`, async (route) => {
    const upload = await page.request.post(`${ORIGIN}/api/admin/media`, {
      headers: { Origin: ORIGIN },
      multipart: { files: { name: 'cap.png', mimeType: 'image/png', buffer: PIXEL } },
    });
    await reply(route, 201, { success: true, data: (await upload.json()).media[0] });
  });

  await page.goto('/admin/products', { timeout: COLD_COMPILE });
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Import from a web page' }).click();
  await page.getByLabel(/Link to the product page/).fill(PAGE.url, { timeout: COLD_COMPILE });
  await page.getByRole('button', { name: 'Read page' }).click();

  await expect(page.getByRole('heading', { name: 'Check the details' })).toBeFocused();
  await expect(page.getByLabel(/Product name/)).toHaveValue(NAME);
  await expect(page.getByText(/Nothing is saved yet/)).toBeVisible();

  await page.getByRole('radio', { name: 'What I pay for it' }).check();
  await page.getByRole('textbox', { name: 'Price', exact: true }).fill('29');
  await page.getByLabel('Option 1').fill('Color');
  await page.getByRole('checkbox', { name: 'Blue' }).uncheck();
  await page.getByRole('button', { name: 'Save draft' }).click();

  await page.waitForURL(/\/admin\/products\/[0-9a-f-]{36}$/, { timeout: COLD_COMPILE });
  await expect(page.getByText(/not on your storefront/)).toBeVisible();

  const { rows: [saved] } = await pool.query(
    `SELECT p.id, p.status, p.is_active, p.base_price, p.cost_price, p.stock_quantity, p.featured_image_url, s.store_slug,
            (SELECT array_agg(v.sku) FROM product_variants v WHERE v.product_id = p.id) AS skus
       FROM products p JOIN stores s ON s.id = p.store_id WHERE p.name = $1`,
    [NAME]
  );
  expect(saved).toMatchObject({
    status: 'draft', is_active: false, base_price: '29.00', cost_price: '10.50', stock_quantity: 0,
    skus: [`E2E-${tag}-Red`],
  });
  expect(saved.featured_image_url).toMatch(/^\/api\/media\//);

  const shop = await page.request.get(`${ORIGIN}/store/${saved.store_slug}/product/${saved.id}`, { timeout: COLD_COMPILE });
  expect(await shop.text()).not.toContain('Washes well.');
});

test('a site that refuses leads to adding the product by hand', async ({ page }) => {
  test.setTimeout(COLD_COMPILE * 2);
  await page.route(`${API}/preview`, (route) =>
    reply(route, 422, { success: false, error: 'That site does not let automated tools read this page.' })
  );
  await page.goto('/admin/products/from-page', { timeout: COLD_COMPILE });
  await page.getByLabel(/Link to the product page/).fill(PAGE.url);
  await page.getByRole('button', { name: 'Read page' }).click();
  await expect(page.getByText('That site does not let automated tools read this page.')).toBeVisible();
  await page.getByRole('link', { name: 'Add it by hand' }).click();
  await expect(page.getByRole('heading', { name: 'Add product', level: 1 })).toBeVisible({ timeout: COLD_COMPILE });
});

test('a warning that wraps is not cut off', async ({ page }) => {
  test.setTimeout(COLD_COMPILE * 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(`${API}/preview`, (route) =>
    reply(route, 200, { success: true, data: { page: PAGE, storeCurrency: 'USD', existing: null } })
  );
  await page.goto('/admin/products/from-page', { timeout: COLD_COMPILE });
  await page.getByLabel(/Link to the product page/).fill(PAGE.url);
  await page.getByRole('button', { name: 'Read page' }).click();
  const hidden = await page.getByRole('list').filter({ hasText: PAGE.warnings[0] }).evaluate(
    (list) => list.scrollWidth - list.clientWidth
  );
  expect(hidden).toBe(0);
});

test('the real route refuses an address on our own network', async ({ page }) => {
  test.setTimeout(COLD_COMPILE * 2);
  await page.goto('/admin/products/from-page', { timeout: COLD_COMPILE });
  await page.getByLabel(/Link to the product page/).fill('http://169.254.169.254/latest/meta-data/');
  await page.getByRole('button', { name: 'Read page' }).click();
  await expect(page.getByText(/could not find a public website/)).toBeVisible({ timeout: COLD_COMPILE });
});
