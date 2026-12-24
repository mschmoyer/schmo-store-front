const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');

/**
 * Choosing a size and colour, from the product page to the stored order.
 *
 * The products cost nothing, which is what lets the journey finish without a card: a zero total is
 * written straight to an order. Everything before that (the choice, the cart, the hold on stock and
 * the server's own pricing) is the same code a paid order goes through.
 *
 * Fixtures are added to a demo shop in the local database and removed afterwards.
 */

/** The dev server compiles a route on its first visit. */
const COLD_COMPILE = 60000;
const SHOP = '/store/demo-electronics';
const tag = randomUUID().slice(0, 8);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const product = { slug: `e2e-shirt-${tag}` };
const variants = {};

test.describe.configure({ mode: 'serial' });
test.skip(!process.env.DATABASE_URL, 'Export DATABASE_URL to add the test products.');

test.beforeAll(async () => {
  const { rows: [store] } = await pool.query(`SELECT id FROM stores WHERE store_slug = 'demo-electronics'`);
  product.storeId = store.id;
  const { rows: [row] } = await pool.query(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active, requires_shipping)
     VALUES ($1, $2::text, 'E2E Shirt', $3, 0, 0, TRUE, TRUE, TRUE) RETURNING id`,
    [store.id, `E2E-${tag}`, product.slug]
  );
  product.id = row.id;
  const values = {};
  for (const [position, name, choices] of [[1, 'Size', ['L', 'XL']], [2, 'Color', ['Black', 'White']]]) {
    const { rows: [option] } = await pool.query(
      `INSERT INTO product_options (store_id, product_id, name, position) VALUES ($1, $2, $3, $4) RETURNING id`,
      [store.id, product.id, name, position]
    );
    for (const [at, value] of choices.entries()) {
      const { rows: [added] } = await pool.query(
        `INSERT INTO product_option_values (store_id, option_id, value, position, swatch) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [store.id, option.id, value, at + 1, { Black: '#000000', White: '#ffffff' }[value] ?? null]
      );
      values[value] = { option: option.id, id: added.id };
    }
  }
  // The product's own variant becomes L / Black. XL / Black is sold out and L / White was never made.
  for (const [size, colour, stock] of [['L', 'Black', 5], ['XL', 'Black', 0], ['XL', 'White', 1]]) {
    const title = `${size} / ${colour}`;
    const sku = `E2E-${tag}-${size}-${colour}`;
    const { rows: [variant] } = title === 'L / Black'
      ? await pool.query(`UPDATE product_variants SET sku = $2, title = $3 WHERE product_id = $1 RETURNING id`, [product.id, sku, title])
      : await pool.query(
        `INSERT INTO product_variants (store_id, product_id, option_key, sku, title, base_price) VALUES ($1, $2, $3::text, $3::text, $4, 0) RETURNING id`,
        [store.id, product.id, sku, title]
      );
    for (const value of [size, colour]) {
      await pool.query(
        `INSERT INTO variant_option_values (variant_id, store_id, option_id, value_id) VALUES ($1, $2, $3, $4)`,
        [variant.id, store.id, values[value].option, values[value].id]
      );
    }
    if (stock) {
      await pool.query(
        `SELECT post_inventory_movement($1, $2, $3, 'initial_stock', NULL, 'e2e', NULL, NULL, NULL, NULL, $4)`,
        [store.id, product.id, stock, variant.id]
      );
    }
    variants[title] = { id: variant.id, sku };
  }
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM orders WHERE id IN (SELECT order_id FROM order_items WHERE product_id = $1)`, [product.id]);
  await pool.query('DELETE FROM products WHERE id = $1', [product.id]);
  await pool.end();
});

/** A choice by its spoken name. */
const choice = (page, name) => page.getByRole('radio', { name, exact: true });

test('two different combinations reach the order as chosen', async ({ page }) => {
  await page.goto(`${SHOP}/product/${product.slug}`);
  await expect(page.getByRole('button', { name: 'Choose size and color' })).toBeDisabled({ timeout: COLD_COMPILE });

  await page.getByText('Black', { exact: true }).last().click();
  await expect(choice(page, 'XL, sold out')).toBeVisible();
  await choice(page, 'L').check({ force: true });
  await expect(page).toHaveURL(new RegExp(`variant=${variants['L / Black'].id}`));
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'E2E Shirt, L / Black added to your cart' })).toHaveCount(1);

  await choice(page, /^White/).check({ force: true });
  await expect(choice(page, /^L/)).not.toBeChecked();
  await choice(page, 'XL').check({ force: true });
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'E2E Shirt, XL / White added to your cart' })).toHaveCount(1);

  await page.goto(`${SHOP}/cart`);
  await expect(page.getByText('L / Black')).toBeVisible({ timeout: COLD_COMPILE });
  await expect(page.getByText('XL / White')).toBeVisible();
  // There is one XL / White, so the cart will not offer a second.
  await expect(page.getByRole('button', { name: 'Increase quantity of E2E Shirt, XL / White' })).toBeDisabled();
  await page.getByRole('button', { name: 'Increase quantity of E2E Shirt, L / Black' }).click();

  await page.goto(`${SHOP}/checkout`);
  await expect(page.getByText('E2E Shirt (XL / White)')).toBeVisible({ timeout: COLD_COMPILE });
  for (const [label, value] of [['First name', 'Ada'], ['Last name', 'Test'], ['Email', 'ada@example.test'], ['Street address', '1 Test St'], ['City', 'Austin'], ['ZIP', '78701']]) {
    await page.getByLabel(new RegExp(label, 'i')).first().fill(value);
  }
  await page.getByLabel(/^State/).selectOption('TX');
  // Leaving an address field prices the cart again, and the button waits for that.
  const priced = page.waitForResponse('**/api/checkout/quote');
  await page.keyboard.press('Tab');
  await priced;
  await expect(page.getByText('E2E Shirt (L / Black)')).toBeVisible();
  const order = page.getByRole('button', { name: 'Place free order' }).first();
  await expect(order).toBeEnabled();
  await order.click();

  await expect(page).toHaveURL(/order-success/, { timeout: COLD_COMPILE });
  await expect(page.getByText(/E2E Shirt \(XL \/ White\)/)).toBeVisible({ timeout: COLD_COMPILE });

  const { rows } = await pool.query(
    `SELECT i.variant_id, i.product_sku, i.variant_title, i.quantity
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE i.product_id = $1 ORDER BY i.product_sku`,
    [product.id]
  );
  expect(rows).toEqual([
    { variant_id: variants['L / Black'].id, product_sku: variants['L / Black'].sku, variant_title: 'L / Black', quantity: 2 },
    { variant_id: variants['XL / White'].id, product_sku: variants['XL / White'].sku, variant_title: 'XL / White', quantity: 1 },
  ]);
  const stock = await pool.query('SELECT variant_id, SUM(on_hand)::int AS n FROM inventory_levels WHERE product_id = $1 GROUP BY 1', [product.id]);
  const left = Object.fromEntries(stock.rows.map((row) => [row.variant_id, row.n]));
  expect(left[variants['L / Black'].id]).toBe(3);
  expect(left[variants['XL / White'].id]).toBe(0);
});

test('a shared link opens on its variant, and works before any script runs', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${SHOP}/product/${product.slug}?variant=${variants['XL / Black'].id}`);
  await expect(page.getByText(`SKU ${variants['XL / Black'].sku}`)).toBeVisible({ timeout: COLD_COMPILE });
  await expect(page.getByRole('button', { name: 'Out of stock' })).toBeDisabled();
  await context.close();
});

test('a cart from before the product had options is asked to choose', async ({ page }) => {
  await page.goto(`${SHOP}/cart`);
  await page.evaluate(([id, storeId]) => {
    window.localStorage.setItem('cart', JSON.stringify([{ product_id: id, quantity: 1, store_id: storeId, name: 'E2E Shirt', price: 0, thumbnail_url: '' }]));
  }, [product.id, product.storeId]);
  await page.reload();
  await expect(page.getByText('Choose the options you want for E2E Shirt.')).toBeVisible({ timeout: COLD_COMPILE });
});

test('the listing sends shoppers to choose rather than quick-adding a guess', async ({ page }) => {
  await page.goto(`${SHOP}/products?q=E2E%20Shirt`);
  const card = page.locator('article').filter({ hasText: 'E2E Shirt' });
  await expect(card).toBeVisible({ timeout: COLD_COMPILE });
  await expect(card.getByRole('button', { name: /quick add/i })).toHaveCount(0);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('a tap on "Choose options" opens the product', async ({ page }) => {
    await page.goto(`${SHOP}/products?q=E2E%20Shirt`);
    const choose = page.getByRole('link', { name: 'Choose options for E2E Shirt' });
    await expect(choose).toBeVisible({ timeout: COLD_COMPILE });
    expect((await choose.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await choose.tap();
    await expect(page).toHaveURL(new RegExp(`/product/${product.slug}`), { timeout: COLD_COMPILE });
  });
});

test('choices can be made by keyboard on a phone-sized screen without overflowing it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SHOP}/product/${product.slug}?variant=${variants['L / Black'].id}`);
  await expect(choice(page, /^L/)).toBeChecked({ timeout: COLD_COMPILE });
  await expect(async () => {
    await choice(page, /^L/).focus();
    await page.keyboard.press('ArrowDown');
    await expect(choice(page, /^XL/)).toBeChecked({ timeout: 1000 });
  }).toPass({ timeout: 20000 });
  await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: false });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
