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
let mugId;

const id = async (sql, values) => (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
const stored = async () => (await db.query('SELECT * FROM products WHERE id = $1', [productId])).rows[0];
const tab = (page, name) => page.getByRole('tab', { name });
const picker = (page) => page.getByRole('button', { name: /^Section:/ });
const goTo = async (page, name) => {
  await picker(page).tap();
  await page.getByRole('dialog', { name: 'Go to' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
  await expect(page.getByRole('dialog')).toBeHidden();
};
const SECTIONS = ['Details', 'Images', 'Pricing', 'Stock & shipping', 'Variants', 'Sourcing', 'SEO', 'Analytics'];
const extraWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
/* On screen is not enough: the save bar is on screen too, and it used to be on top. */
const covered = (field) => field.evaluate((el) => {
  const { left, width, top, height } = el.getBoundingClientRect();
  return document.elementFromPoint(left + width / 2, top + height / 2) !== el;
});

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
  mugId = await id(product, [storeId, 'mug', 'Mug']);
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

test('the tabs work by keyboard', async ({ page }) => {
  await tab(page, 'Details').focus();
  await page.keyboard.press('End');
  await expect(tab(page, 'Analytics')).toBeFocused();
  await expect(tab(page, 'Analytics')).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByLabel('Meta Title')).toBeVisible();
  await expect(picker(page)).toBeHidden();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('every section is reachable from the picker, none wider than the screen', async ({ page }) => {
    await expect(page.getByRole('tablist', { name: 'Product sections' })).toBeHidden();
    expect((await page.getByLabel('Product Name').boundingBox()).y).toBeLessThan(340);
    for (const name of SECTIONS) {
      await goTo(page, name);
      await expect(picker(page)).toHaveAccessibleName(new RegExp(`^Section: ${name}`));
      expect(await extraWidth(page), `${name} is wider than the screen`).toBeLessThanOrEqual(0);
    }
    await goTo(page, 'Details');
    await page.getByLabel('Product Name').fill('Tee three');
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeInViewport({ ratio: 0.95 });
  });

  test('leaving by the back arrow with unsaved edits asks first, and Preview does not', async ({ page }) => {
    const name = page.getByLabel('Product Name');
    await name.fill('Not saved');
    const questions = [];
    let answer = false;
    page.on('dialog', (dialog) => {
      questions.push(dialog.message());
      return answer ? dialog.accept() : dialog.dismiss();
    });

    await page.getByRole('button', { name: 'More actions' }).tap();
    const popup = page.waitForEvent('popup');
    await page.getByRole('menuitem', { name: 'Preview' }).tap();
    const preview = await popup;
    await preview.waitForURL(`**/store/${slug}/product/${productId}`);
    await preview.close();
    expect(questions).toHaveLength(0);

    await page.getByRole('link', { name: 'Back to products' }).tap();
    await expect.poll(() => questions.length).toBe(1);
    await expect(page).toHaveURL(new RegExp(productId));
    await expect(name).toHaveValue('Not saved');

    answer = true;
    await page.getByRole('link', { name: 'Back to products' }).tap();
    await expect(page).toHaveURL(/\/admin\/products(\?|$)/);
  });

  test('Discard puts the stored product back and stays on the page', async ({ page }) => {
    const name = page.getByLabel('Product Name');
    const before = await name.inputValue();
    await expect(page.getByRole('button', { name: 'Discard' })).toBeHidden();
    await name.fill('Not saved');
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Discard' }).tap();
    await expect(name).toHaveValue(before);
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeHidden();
    await expect(page).toHaveURL(new RegExp(productId));
  });

  test('a problem opens the section that fixes it, and goes once that is saved', async ({ page }) => {
    await page.goto(`/admin/products/${mugId}`);
    const toFix = page.getByRole('button', { name: /things? to fix/ });
    const count = async () => Number.parseInt(await toFix.textContent(), 10);
    await toFix.tap();
    const before = await count();
    await page.getByRole('button', { name: /No cost recorded/ }).tap();
    await expect(picker(page)).toHaveAccessibleName(/^Section: Pricing/);
    await page.getByLabel('Cost Price').fill('5');
    await page.getByRole('button', { name: 'Save Changes' }).tap();
    await expect.poll(count).toBe(before - 1);
    await toFix.tap();
    await expect(page.getByRole('button', { name: /No cost recorded/ })).toHaveCount(0);
  });
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test('the last section is in reach, and a refused save shows the field', async ({ page }) => {
    await goTo(page, 'Analytics');
    await goTo(page, 'SEO');
    await page.getByLabel('Meta Title').fill('x'.repeat(61));
    await goTo(page, 'Details');
    await page.getByRole('button', { name: 'Save Changes' }).tap();
    const title = page.getByLabel('Meta Title');
    await expect(title).toBeFocused();
    await expect(picker(page)).toHaveAccessibleName(/^Section: SEO.*1 to fix/);
    await expect.poll(() => covered(title)).toBe(false);
    expect(await extraWidth(page)).toBeLessThanOrEqual(0);
  });
});
