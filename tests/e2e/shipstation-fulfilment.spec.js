const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { MOCK_KEY } = require('../fixtures/shipstation');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * An order's whole trip: taken before ShipStation was connected, flagged, sent, labelled there, and
 * back as shipped with its tracking number. The rules are pinned in
 * `src/lib/shipstation/__tests__/fulfilment.test.ts`; this proves the screens reach them.
 */

test.setTimeout(120_000);

const MOCK = `http://127.0.0.1:${process.env.MOCK_SHIPSTATION_PORT ?? 4010}`;
const db = new Pool({ connectionString: databaseUrl() });
test.afterAll(() => db.end());

/** Insert a paid order for one mug. */
async function paidOrder(storeId) {
  const number = `E2E-${randomUUID().slice(0, 8)}`;
  const { rows } = await db.query(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
        shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
        shipping_postal_code, shipping_country, shipping_method, subtotal, total_amount, payment_status, status)
     VALUES ($1, $2, 'shopper@example.com', 'Sam', 'Shopper', 'Sam', 'Shopper', '1 Main St', 'Austin', 'TX',
             '78701', 'US', 'standard', 18, 18, 'paid', 'processing') RETURNING id`,
    [storeId, number]
  );
  await db.query(
    `INSERT INTO order_items (order_id, store_id, product_id, product_sku, product_name, unit_price, quantity, total_price)
     SELECT $1, $2, id, sku, name, 18, 1, 18 FROM products WHERE store_id = $2 AND sku = 'MOCK-MUG-01'`,
    [rows[0].id, storeId]
  );
  return { id: rows[0].id, number };
}

test('an unsent order is flagged, sent, and comes back shipped with tracking', async ({ page }) => {
  const email = `ship-${randomUUID().slice(0, 8)}@example.com`;
  await signIn(page, email);
  await page.request.get(`${ORIGIN}/api/onboarding/account`);
  await page.goto('/create-store');
  await page.getByLabel('Store name').fill(`Ship Shop ${email.slice(5, 13)}`);
  await expect(page.getByLabel('Store address')).not.toHaveValue('', { timeout: 20_000 });
  await page.getByRole('button', { name: /^Continue$/ }).click();
  await page.getByLabel(/API key/i).first().fill(MOCK_KEY);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('heading', { name: 'Pull in your catalog' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Start sync' }).click();
  await expect(page.getByRole('heading', { name: 'Style it and publish' })).toBeVisible({ timeout: 30_000 });

  const { rows } = await db.query(
    'SELECT s.id FROM stores s JOIN users u ON u.id = s.owner_id WHERE u.email = $1',
    [email]
  );
  const order = await paidOrder(rows[0].id);
  await db.query(`UPDATE orders SET fulfillment_sync_status = 'not_applicable' WHERE id = $1`, [order.id]);

  await page.goto('/admin/orders');
  await expect(page.getByText('1 paid order is not in ShipStation')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Show them' }).click();
  await page.getByRole('link', { name: order.number }).click();
  await page.getByRole('button', { name: 'Send to ShipStation' }).click();
  await expect(page.getByText('Order sent to ShipStation')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('This order is not in ShipStation')).toHaveCount(0);

  const headers = { 'api-key': MOCK_KEY };
  const found = await page.request.get(`${MOCK}/v2/shipments?external_shipment_id=${order.number}`, { headers });
  const { shipments } = await found.json();
  expect(shipments).toHaveLength(1);
  expect(shipments[0].packages[0].weight).toEqual({ value: 12, unit: 'ounce' });
  const bought = await page.request.post(`${MOCK}/v2/labels/shipment/${shipments[0].shipment_id}`, { headers });
  const { tracking_number: tracking } = await bought.json();

  await page.goto('/admin/orders?status=');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('1 order updated from ShipStation.')).toBeVisible({ timeout: 30_000 });
  await page.goto(`/admin/orders/${order.id}`);
  await expect(page.getByText(new RegExp(tracking))).toBeVisible({ timeout: 30_000 });
});
