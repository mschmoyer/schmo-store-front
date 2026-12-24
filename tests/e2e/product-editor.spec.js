const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { signIn } = require('../fixtures/sign-in');

/** The product editor's tabs, on a store of their own. */
const db = new Pool({ connectionString: databaseUrl() });
const slug = `editor-${randomUUID()}`;
const email = `${slug}@example.test`;
let ownerId;
let productId;

const id = async (sql, values) => (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
const stored = async () => (await db.query('SELECT * FROM products WHERE id = $1', [productId])).rows[0];
const tab = (page, name) => page.getByRole('tab', { name });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  ownerId = await id(
    `INSERT INTO users (email, first_name, last_name, email_verified, is_active)
     VALUES ($1, 'Editor', 'Fixture', TRUE, TRUE)`,
    [email]
  );
  const storeId = await id(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Editor Fixture', $2, TRUE, TRUE)`,
    [ownerId, slug]
  );
  const product = `INSERT INTO products (store_id, sku, name, slug, base_price, is_active)
                   VALUES ($1, $2, $3, $2, 20, TRUE)`;
  productId = await id(product, [storeId, 'tee', 'Tee']);
  await id(product, [storeId, 'taken', 'Other']);
});

test.afterAll(async () => {
  if (ownerId) {
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  }
  await db.end();
});

test.beforeEach(async ({ page }) => {
  await signIn(page, email);
  await page.goto(`/admin/products/${productId}`);
  await expect(page.getByLabel('Product Name')).toHaveValue(/Tee/);
});

test('edits on several tabs are saved together, and a reload returns to the tab', async ({ page }) => {
  await page.getByLabel('Product Name').fill('Tee two');
  await tab(page, 'Pricing').click();
  await page.getByLabel('Cost Price').fill('7.5');
  await tab(page, 'Stock & shipping').click();
  await page.getByLabel('Length').fill('12');
  await tab(page, 'SEO').click();
  await page.getByLabel('Meta Title').fill('A fine tee');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('All changes saved')).toBeVisible();
  const row = await stored();
  expect(row).toMatchObject({ name: 'Tee two', meta_title: 'A fine tee' });
  expect([Number(row.cost_price), Number(row.length)]).toEqual([7.5, 12]);

  await page.reload();
  await expect(tab(page, 'SEO')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Meta Title')).toHaveValue('A fine tee');
});

test('a refused save leads to the field, whoever refused it', async ({ page }) => {
  await tab(page, 'Pricing').click();
  await page.getByLabel('Sale Price').fill('50');
  await tab(page, 'Images').click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByLabel('Sale Price')).toBeFocused();
  await expect(tab(page, /Pricing.*1 to fix/)).toHaveAttribute('aria-selected', 'true');
  await page.getByLabel('Sale Price').fill('');

  await tab(page, 'Details').click();
  await page.getByLabel(/^SKU/).fill('taken');
  await tab(page, 'SEO').click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByLabel(/^SKU/)).toBeFocused();
  await expect(page.getByLabel('Meta Title')).toBeHidden();
  expect((await stored()).sku).toBe('tee');
});

test('variants are kept while another tab is open, and save by themselves', async ({ page }) => {
  await tab(page, 'Variants').click();
  await page.getByLabel('New option name').fill('Size');
  await page.getByLabel('New option values').fill('M, XL');
  await page.getByRole('button', { name: 'Add option' }).click();
  await tab(page, 'Details').click();
  await tab(page, /Variants.*unsaved changes/).click();
  await page.getByLabel('Sourcing link for XL').fill('https://printify.example/xl');
  await page.getByRole('button', { name: 'Save variants' }).click();
  await expect(tab(page, /^Variants$/)).toBeVisible();

  await tab(page, 'Pricing').click();
  await expect(page.getByText(/Price and cost are set per variant/)).toBeVisible();
  await page.getByRole('button', { name: 'Purchase more' }).click();
  await expect(page.getByRole('menuitem', { name: /XL/ })).toHaveAttribute('href', 'https://printify.example/xl');
});

test('the tabs work by keyboard, and on a phone without widening the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await tab(page, 'Details').focus();
  await page.keyboard.press('End');
  await expect(tab(page, 'Analytics')).toBeFocused();
  await expect(tab(page, 'Analytics')).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByLabel('Meta Title')).toBeVisible();
  for (const name of ['Details', 'Images', 'Pricing', 'Stock & shipping', 'Variants', 'Sourcing', 'SEO', 'Analytics']) {
    await tab(page, name).click();
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(extra, `${name} is wider than the screen`).toBeLessThanOrEqual(0);
  }
  await tab(page, 'Details').click();
  await page.getByLabel('Product Name').fill('Tee three');
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeInViewport({ ratio: 0.95 });
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test('a swipe reaches the last tab, and a refused save shows the field', async ({ page }) => {
    const list = page.getByRole('tablist', { name: 'Product sections' });
    await list.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    /* The row says there is more, and stops saying so at the end. */
    await expect(list).toHaveAttribute('data-more-end');
    await expect(list).not.toHaveAttribute('data-more-start');
    const box = await list.boundingBox();
    const touch = await page.context().newCDPSession(page);
    await expect(async () => {
      await touch.send('Input.synthesizeScrollGesture', {
        x: box.x + box.width - 30, y: box.y + box.height / 2, xDistance: -150, gestureSourceType: 'touch'
      });
      await expect(tab(page, 'Analytics')).toBeInViewport({ ratio: 0.95, timeout: 100 });
    }).toPass({ timeout: 10_000 });
    await expect(list).not.toHaveAttribute('data-more-end');
    await expect(list).toHaveAttribute('data-more-start');

    await tab(page, 'SEO').tap();
    await page.getByLabel('Meta Title').fill('x'.repeat(61));
    await tab(page, 'Details').tap();
    await page.getByRole('button', { name: 'Save Changes' }).tap();
    await expect(page.getByLabel('Meta Title')).toBeFocused();
    await expect(tab(page, /^SEO/)).toBeInViewport({ ratio: 0.95 });
    /* On screen is not enough: the save bar is on screen too, and it used to be on top. */
    const covered = () => page.getByLabel('Meta Title').evaluate((el) => {
      const { left, width, top, height } = el.getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2) !== el;
    });
    await expect.poll(covered).toBe(false);
  });
});
