const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { signIn } = require('../fixtures/sign-in');

/** The variant editor on a phone, on a store of its own. */
const db = new Pool({ connectionString: databaseUrl() });
const slug = `phone-${randomUUID()}`;
const email = `${slug}@example.test`;
/** The dev server compiles a route on its first visit. */
const COLD_COMPILE = 60000;
let ownerId;
let storeId;
let productId;

const id = async (sql, values) => (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
/** Stored prices by variant title, in cents. */
const prices = async () => {
  const { rows } = await db.query(
    'SELECT title, ROUND(base_price * 100)::int AS cents FROM product_variants WHERE product_id = $1',
    [productId]
  );
  return Object.fromEntries(rows.map((row) => [row.title, row.cents]));
};
const row = (page, title) => page.getByRole('button', { name: new RegExp(`^${title} `) });
const save = (page) => page.getByRole('button', { name: 'Save variants' });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeAll(async () => {
  ownerId = await id(
    `INSERT INTO users (email, first_name, last_name, email_verified, is_active)
     VALUES ($1, 'Phone', 'Fixture', TRUE, TRUE)`,
    [email]
  );
  storeId = await id(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Phone Fixture', $2, TRUE, TRUE)`,
    [ownerId, slug]
  );
});

test.afterAll(async () => {
  if (ownerId) {
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  }
  await db.end();
});

/* A fresh product each time, so no test reads what another saved. */
test.beforeEach(async ({ page, baseURL }) => {
  const sku = `P${randomUUID().slice(0, 8)}`;
  productId = await id(
    `INSERT INTO products (store_id, sku, name, slug, base_price, is_active)
     VALUES ($1, $2::text, 'Phone Tee', $2::text, 20, TRUE)`,
    [storeId, sku]
  );
  await signIn(page, email);

  const url = `/api/admin/products/${productId}/variants`;
  const { data } = await (await page.request.get(url, { timeout: COLD_COMPILE })).json();
  const [first] = data.variants;
  const variant = (size, colour) => ({
    ...(size === 'S' && colour === 'Black' ? { id: first.id } : {}),
    options: [size, colour], sku: `${sku}-${size}-${colour}`, barcode: null, priceCents: 2000,
    salePriceCents: null, costCents: null, weight: null, weightUnit: 'lb', requiresShipping: true,
    trackInventory: true, allowBackorder: false, imageMediaId: null, isActive: true
  });
  const made = await page.request.put(url, {
    headers: { Origin: baseURL },
    data: {
      version: data.version,
      options: [
        { name: 'Size', values: ['S', 'M'].map((value) => ({ value, swatch: null })) },
        { name: 'Color', values: [{ value: 'Black', swatch: '#111214' }, { value: 'White', swatch: '#ffffff' }] }
      ],
      variants: ['S', 'M'].flatMap((size) => ['Black', 'White'].map((colour) => variant(size, colour)))
    }
  });
  expect(made.ok(), await made.text()).toBe(true);

  await page.goto(`/admin/products/${productId}?tab=variants`);
  await expect(row(page, 'S / Black')).toBeVisible({ timeout: COLD_COMPILE });
});

test('a named variant is priced in its sheet, and only it changes', async ({ page }) => {
  await expect(page.getByRole('table', { name: 'Variants' })).toHaveCount(0);
  await row(page, 'M / Black').tap();
  const sheet = page.getByRole('dialog', { name: 'M / Black' });
  const price = sheet.getByLabel('Price for M / Black', { exact: true });
  expect(await price.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
  await price.fill('34.50');
  await sheet.getByRole('button', { name: 'Done' }).tap();
  await expect(row(page, 'M / Black')).toContainText('$34.50');

  const bar = page.locator('[data-unsaved-variants]');
  await expect(bar).toBeInViewport({ ratio: 1 });
  expect((await bar.boundingBox()).height).toBeLessThanOrEqual(64);

  await save(page).tap();
  await expect(page.getByText('Unsaved variant changes')).toHaveCount(0);
  expect(await prices()).toEqual({
    'S / Black': 2000, 'S / White': 2000, 'M / Black': 3450, 'M / White': 2000
  });
});

test('a refused save names the variant and the reason on screen, and can be fixed', async ({ page }) => {
  await row(page, 'M / White').tap();
  await page.getByLabel('Sale price for M / White').fill('90');
  await page.getByRole('button', { name: 'Done' }).tap();
  await save(page).tap();

  await expect(row(page, 'M / White')).toBeFocused();
  await expect(row(page, 'M / White')).toBeInViewport({ ratio: 1 });
  await expect(row(page, 'M / White')).toContainText('A sale price must be below the price');
  await expect(page.getByText('Nothing was saved. 1 variant needs fixing, marked above.')).toBeVisible();

  await row(page, 'M / White').tap();
  await page.getByLabel('Sale price for M / White').fill('15');
  await page.getByRole('button', { name: 'Done' }).tap();
  await save(page).tap();
  await expect(page.getByText('Unsaved variant changes')).toHaveCount(0);
  const { rows } = await db.query(
    `SELECT sale_price FROM product_variants WHERE product_id = $1 AND title = 'M / White'`,
    [productId]
  );
  expect(Number(rows[0].sale_price)).toBe(15);
});

test('variants picked in select mode are priced together', async ({ page }) => {
  await page.getByRole('button', { name: 'Select', exact: true }).tap();
  await page.getByRole('checkbox', { name: 'Select S / Black' }).tap();
  await page.getByRole('checkbox', { name: 'Select M / White' }).tap();
  const bulk = page.getByRole('group', { name: 'Bulk edit' });
  await bulk.getByLabel('Set to').fill('12');
  await bulk.getByRole('button', { name: 'Apply' }).tap();
  await page.getByRole('button', { name: 'Done' }).tap();
  await save(page).tap();
  await expect(page.getByText('Unsaved variant changes')).toHaveCount(0);
  expect(await prices()).toEqual({
    'S / Black': 1200, 'S / White': 2000, 'M / Black': 2000, 'M / White': 1200
  });
});

test('nothing runs off the side of a 320px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await overflow(page), 'list').toBeLessThanOrEqual(0);

  await row(page, 'S / Black').tap();
  const sheet = page.getByRole('dialog', { name: 'S / Black' });
  expect(
    await sheet.evaluate((el) => [el, ...el.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= 320.5)),
    'sheet'
  ).toBe(true);
  await sheet.getByLabel('Price for S / Black', { exact: true }).fill('21');
  await sheet.getByRole('button', { name: 'Done' }).tap();
  for (const name of ['Discard changes', 'Save variants']) {
    const label = page.getByRole('button', { name }).locator('.mantine-Button-label');
    expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth), `${name} is cut off`).toBeLessThanOrEqual(0);
  }

  await page.getByRole('button', { name: 'Select', exact: true }).tap();
  await page.getByRole('checkbox', { name: 'Select S / Black' }).tap();
  expect(await overflow(page), 'select mode').toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Done' }).tap();

  await page.getByRole('button', { name: 'Edit options' }).tap();
  await expect(page.getByLabel('Option 1 name')).toBeVisible();
  expect(await overflow(page), 'options').toBeLessThanOrEqual(0);
  const remove = await page.getByRole('button', { name: 'Remove Size value S' }).boundingBox();
  expect(Math.min(remove.width, remove.height)).toBeGreaterThanOrEqual(44);
});
