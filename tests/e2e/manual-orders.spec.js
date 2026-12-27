const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { signIn } = require('../fixtures/sign-in');

/** Adding an order by hand and cancelling it, on a phone and on a store of its own. */
const db = new Pool({ connectionString: databaseUrl() });
const slug = `manual-${randomUUID()}`;
const email = `${slug}@example.test`;
/** The dev server compiles a route on its first visit. */
const COLD_COMPILE = 60000;
let ownerId;
let storeId;

const one = async (sql, values) => (await db.query(sql, values)).rows[0];
const stock = async () =>
  (
    await one(
      `SELECT SUM(l.on_hand)::int AS units FROM inventory_levels l JOIN products p ON p.id = l.product_id
        WHERE p.store_id = $1 AND p.sku = 'E2E-MUG'`,
      [storeId]
    )
  ).units;
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** Search for the mug and put it on the order. */
async function pickMug(page) {
  const search = page.getByRole('textbox', { name: 'Find a product' });
  await expect(search).toBeVisible({ timeout: COLD_COMPILE });
  await search.tap();
  await search.fill('e2e-mug');
  const found = page.getByRole('option', { name: /Speckled Mug/ });
  await expect(found).toContainText('5 left', { timeout: COLD_COMPILE });
  await found.tap();
  await expect(page.getByLabel('Quantity of Speckled Mug')).toHaveValue('1');
}

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeAll(async () => {
  ownerId = (
    await one(
      `INSERT INTO users (email, first_name, last_name, email_verified, is_active)
       VALUES ($1, 'Manual', 'Fixture', TRUE, TRUE) RETURNING id`,
      [email]
    )
  ).id;
  storeId = (
    await one(
      `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public, is_demo)
       VALUES ($1, 'Manual Fixture', $2, TRUE, TRUE, TRUE) RETURNING id`,
      [ownerId, slug]
    )
  ).id;
  await db.query(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active)
     VALUES ($1, 'E2E-MUG', 'Speckled Mug', 'speckled-mug', 12.5, 5, TRUE, TRUE)`,
    [storeId]
  );
});

test.afterAll(async () => {
  if (ownerId) {
    for (const table of ['job_queue', 'orders', 'products']) {
      await db.query(`DELETE FROM ${table} WHERE store_id = $1`, [storeId]);
    }
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.query('DELETE FROM rate_limits WHERE key LIKE $1', [`manual-order-%:${ownerId}`]);
  }
  await db.end();
});

test.beforeEach(({ page }) => signIn(page, email));

test('an order is added, held, and cancelled with its stock put back', async ({ page }) => {
  test.setTimeout(240000);
  await page.goto('/admin/orders');
  await page.getByRole('link', { name: 'Add order' }).tap({ timeout: COLD_COMPILE });
  await pickMug(page);
  await page.getByLabel('Quantity of Speckled Mug').fill('2');

  // It says what is missing, and how it was paid is never filled in for the merchant.
  const preview = page.getByRole('button', { name: 'Preview order' });
  await preview.tap();
  await expect(page.getByText('Enter the customer’s first name.')).toBeInViewport();
  await page.getByLabel('First name').fill('Sam');
  await page.getByLabel('Last name').fill('Ortiz');
  await page.getByLabel('Street address').fill('1 Way');
  await page.getByLabel('City').fill('Austin');
  await page.getByLabel('State').fill('tx');
  await page.getByLabel('ZIP or postal code').fill('78701');
  await preview.tap();
  await expect(page.getByText('Choose how the customer paid.')).toBeInViewport();
  await page.getByRole('textbox', { name: 'How did they pay?' }).tap();
  await page.getByRole('option', { name: 'Cash' }).tap();
  await page.getByLabel('Discount').fill('5');
  await page.getByLabel('Shipping charged').fill('7.25');
  await page.getByLabel('Tax charged').fill('1.65');
  await expect(page.getByLabel('Email the customer about this order')).toBeDisabled();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await preview.tap();

  await expect(page.getByRole('heading', { name: 'Check this order' })).toBeFocused({ timeout: COLD_COMPILE });
  await expect(page.getByText('$28.90')).toBeVisible();
  await expect(page.getByText('1 Way, Austin, TX 78701, US')).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect(await stock()).toBe(5);

  // Going back loses nothing.
  await page.getByRole('button', { name: 'Change it' }).tap();
  await expect(page.getByLabel('First name')).toHaveValue('Sam');
  await preview.tap();

  // The price moves before it is added: nothing is written, and a fresh preview shows the new one.
  const reprice = (to) => db.query(`UPDATE product_variants SET base_price = $2 WHERE store_id = $1`, [storeId, to]);
  await expect(page.getByRole('heading', { name: 'Check this order' })).toBeVisible();
  await reprice(13);
  const add = page.getByRole('button', { name: 'Add order' });
  await add.tap();
  await expect(page.getByText(/was \$12\.50 and is now \$13\.00/)).toBeVisible({ timeout: COLD_COMPILE });
  await page.getByRole('button', { name: 'Preview again' }).tap();
  await expect(page.getByText('$29.90')).toBeVisible();
  await add.tap();

  await expect(page.getByRole('button', { name: 'Release order' })).toBeVisible({ timeout: COLD_COMPILE });
  await expect(page.getByText('Added by hand', { exact: true })).toBeVisible();
  await expect(page.getByText('Paid outside RebelShops: Cash')).toBeVisible();
  expect(await stock()).toBe(3);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const number = await page.getByRole('heading', { level: 1 }).textContent();

  await page.getByRole('button', { name: 'Cancel order' }).tap();
  const dialog = page.getByRole('dialog', { name: `Cancel ${number}?` });
  await expect(dialog).toContainText('go back into your stock');
  await expect(dialog).toContainText('No money moves');
  await dialog.getByRole('button', { name: 'Yes, cancel it' }).tap();
  await expect(page.getByText('cancelled', { exact: true })).toBeVisible({ timeout: COLD_COMPILE });
  await expect(page.getByRole('button', { name: /Cancel order|Release order/ })).toHaveCount(0);
  expect(await stock()).toBe(5);
  const { rows } = await db.query(
    `SELECT status, source, total_amount FROM orders WHERE store_id = $1`,
    [storeId]
  );
  expect(rows).toEqual([{ status: 'cancelled', source: 'manual', total_amount: '29.90' }]);
  await reprice(12.5);
});

test('a pickup asks for no address, and is finished rather than released', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/admin/orders/new');
  await pickMug(page);
  await page.getByLabel('First name').fill('Ada');
  await page.getByText('Customer picks it up').tap();
  await expect(page.getByLabel('Street address')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'How did they pay?' }).tap();
  await page.getByRole('option', { name: 'Card, taken elsewhere' }).tap();
  await page.getByRole('button', { name: 'Preview order' }).tap();
  await expect(page.getByText('Picked up in person')).toBeVisible({ timeout: COLD_COMPILE });
  await page.getByRole('button', { name: 'Add order' }).tap();

  const finish = page.getByRole('button', { name: 'Mark as picked up' });
  await expect(finish).toBeVisible({ timeout: COLD_COMPILE });
  await expect(page.getByRole('button', { name: 'Release order' })).toHaveCount(0);
  await expect(page.getByText('Picked up in person')).toBeVisible();
  await finish.tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as picked up' }).tap();
  await expect(page.getByText('completed', { exact: true })).toBeVisible({ timeout: COLD_COMPILE });

  await page.goto('/admin/orders?status=');
  await expect(page.getByText('Added by hand').first()).toBeVisible({ timeout: COLD_COMPILE });
});
