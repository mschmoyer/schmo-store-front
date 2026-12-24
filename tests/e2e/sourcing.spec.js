const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { signIn } = require('../fixtures/sign-in');

/**
 * From an order line to the supplier's page, and the list settings that are remembered on the way.
 *
 * Runs on a store of its own, so it neither edits the demo catalogue nor depends on what is in it.
 */
const db = new Pool({ connectionString: databaseUrl() });
const slug = `sourcing-${randomUUID()}`;
const email = `${slug}@example.test`;
const LINK = 'https://printify.example/app/products/123';
let ownerId;
let productId;
let orderId;

const id = async (sql, values) => (await db.query(`${sql} RETURNING id`, values)).rows[0].id;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  ownerId = await id(
    `INSERT INTO users (email, first_name, last_name, email_verified, is_active)
     VALUES ($1, 'Sourcing', 'Fixture', TRUE, TRUE)`,
    [email]
  );
  const storeId = await id(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Sourcing Fixture', $2, TRUE, TRUE)`,
    [ownerId, slug]
  );
  await id('INSERT INTO suppliers (store_id, name) VALUES ($1, $2)', [storeId, 'Printify']);
  const product = `INSERT INTO products (store_id, sku, name, slug, base_price, is_active)
                   VALUES ($1, $2, $3, $2, 20, $4)`;
  productId = await id(product, [storeId, 'tee', 'Printed tee', true]);
  await id(product, [storeId, 'draft', 'Unfinished mug', false]);
  orderId = await id(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
       shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
       shipping_postal_code, billing_first_name, billing_last_name, billing_address_line1, billing_city,
       billing_state, billing_postal_code, subtotal, total_amount, payment_method, payment_status, status)
     VALUES ($1, $2, 'shopper@example.test', 'Ada', 'L', 'Ada', 'L', '1 Way', 'Austin', 'TX', '78701',
       'Ada', 'L', '1 Way', 'Austin', 'TX', '78701', 20, 20, 'card', 'paid', 'processing')`,
    [storeId, `S-${randomUUID().slice(0, 12)}`]
  );
  await id(
    `INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name, unit_price, quantity, total_price)
     VALUES ($1, $2, $3, 'tee', 'Printed tee', 20, 1, 20)`,
    [storeId, orderId, productId]
  );
});

test.afterAll(async () => {
  if (ownerId) {
    await db.query('DELETE FROM orders WHERE store_id IN (SELECT id FROM stores WHERE owner_id = $1)', [ownerId]);
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  }
  await db.end();
});

test.beforeEach(async ({ page }) => {
  await signIn(page, email);
});

test('an order line leads to the missing link, and then to the supplier', async ({ page, context }) => {
  await context.route('https://printify.example/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Supplier page</h1>' })
  );

  await page.goto(`/admin/orders/${orderId}`);
  await page.getByRole('link', { name: 'Add sourcing link for Printed tee' }).click();
  await expect(page.getByLabel('Sourcing link')).toBeFocused();

  await page.getByRole('textbox', { name: 'Supplier' }).click();
  await page.getByRole('option', { name: 'Printify' }).click();
  await page.getByLabel('Sourcing link').fill(LINK);
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('link', { name: /Purchase more on printify.example/ })).toHaveAttribute('href', LINK);

  await page.goto(`/admin/orders/${orderId}`);
  await expect(page.getByText('Printify · printify.example')).toBeVisible();
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Purchase more Printed tee/ }).click();
  const supplier = await popup;
  await expect(supplier.getByRole('heading', { name: 'Supplier page' })).toBeVisible();
  expect(await supplier.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);

  await page.getByRole('link', { name: 'Printed tee', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/products/${productId}`));
});

test('Products opens on active, and on the last view after that', async ({ page }) => {
  await page.goto('/admin/products');
  await expect(page.getByRole('link', { name: 'Printed tee' })).toBeVisible();
  await expect(page.getByText('Unfinished mug')).toHaveCount(0);
  await expect(page).toHaveURL(/view=active/);

  await page.getByRole('tab', { name: /^All/ }).click();
  await expect(page.getByText('Unfinished mug')).toBeVisible();

  await page.goto('/admin/products');
  await expect(page.getByText('Unfinished mug')).toBeVisible();
  await expect(page).toHaveURL(/view=all/);

  await page.goto('/admin/products?view=active');
  await expect(page.getByRole('link', { name: 'Printed tee' })).toBeVisible();
  await expect(page.getByText('Unfinished mug')).toHaveCount(0);
});
