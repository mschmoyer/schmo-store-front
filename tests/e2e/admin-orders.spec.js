const { expect } = require('@playwright/test');
const { Pool } = require('pg');
const { adminAuthFixture } = require('../fixtures/admin-auth');
const { databaseUrl } = require('../fixtures/database');

/**
 * Admin Orders — end-to-end coverage.
 *
 * There was no `/admin/orders` route, no `/api/admin/orders` endpoint and no
 * nav entry, while the database held 27 orders worth $6,311.79 for this store
 * and 51 tracking numbers. The consequence a merchant would actually have felt:
 * **five orders sat unshipped for 61 to 73 days — $1,946.55 — and nothing in
 * the application mentioned it.**
 *
 * These tests are written against that failure. They check that the money and
 * the ageing orders are on screen, that the numbers match the database, and
 * that the page cannot quietly show an empty list when the request fails.
 *
 * Expected figures come from the database rather than from constants, which went stale the first time
 * the demo data was edited and stayed red after that.
 */

const db = new Pool({ connectionString: databaseUrl() });
adminAuthFixture.afterAll(() => db.end());

/** Orders for the demo store the page should call stuck, longest-waiting first. */
async function ageingOrders() {
  const { rows } = await db.query(
    `SELECT o.order_number AS number, CURRENT_DATE - o.created_at::date AS days
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE s.store_slug = 'demo-electronics' AND o.status IN ('pending', 'processing')
        AND o.created_at < CURRENT_DATE - 7
      ORDER BY o.created_at`
  );
  expect(rows.length, 'the demo data must include orders that have waited over a week').toBeGreaterThan(0);
  return rows;
}

adminAuthFixture.describe('Admin orders — the page exists and leads with what is stuck', () => {
  adminAuthFixture.beforeEach(async ({ adminPage }) => {
    await adminPage.goto('/admin/orders');
    await adminPage.waitForLoadState('networkidle');
  });

  adminAuthFixture('is reachable from the sidebar', async ({ adminPage }) => {
    // The nav had eleven items and none of them was Orders.
    await adminPage.goto('/admin');
    await adminPage.getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(adminPage).toHaveURL(/\/admin\/orders/);
    await expect(adminPage.locator('h1')).toContainText('Orders');
  });

  adminAuthFixture('makes the ageing orders impossible to miss', async ({ adminPage }) => {
    /*
     * Read the figures from the API rather than restating them. The demo seed
     * generates its stranded orders relative to today, so the count, the money
     * and the age all move; what must hold is that whatever the summary says is
     * what the merchant is shown.
     */
    const [response] = await Promise.all([
      adminPage.waitForResponse(
        (res) => res.url().includes('/api/admin/orders?') && res.status() === 200
      ),
      adminPage.goto('/admin/orders'),
    ]);
    const { summary } = (await response.json()).data;

    // The seed exists to reproduce the audit's finding; no stranded orders here
    // would mean the fixture, not the page, had stopped doing its job.
    expect(summary.ageingCount).toBeGreaterThan(0);

    // The money at stake and the age of the worst offender, both on the tiles.
    const money = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(summary.unshippedValue);
    await expect(adminPage.getByText(money).first()).toBeVisible();
    await expect(
      adminPage.getByText(new RegExp(`${summary.oldestUnshippedDays} days`)).first()
    ).toBeVisible();

    /*
     * The full sentence used to be a full-width banner above the tiles. It is
     * now the warning mark on the tile it describes — which means it has to be
     * reachable and carry the same facts, not merely be gone.
     */
    const warning = adminPage.getByRole('img', { name: /unshipped for more than \d+ days/ });
    await expect(warning).toBeVisible();
    await expect(warning).toHaveAccessibleName(
      new RegExp(
        `^${summary.ageingCount} orders? ha[sv]e? been unshipped for more than ` +
          `${summary.ageingThresholdDays} days`
      )
    );

    await warning.hover();
    await expect(
      adminPage
        .getByRole('tooltip')
        .filter({ hasText: `oldest has been waiting ${summary.oldestUnshippedDays} days` })
    ).toBeVisible();
  });

  adminAuthFixture('reloads on demand without leaving the page', async ({ adminPage }) => {
    /*
     * Orders are written here at checkout and never imported from ShipStation —
     * the V2 contract has no order resource — so Refresh pulls shipment status
     * onto rows the store already holds and reloads the list. What this checks
     * is that pressing it re-reads the list in place; the ShipStation leg has no
     * credential in a test environment and reports itself as not connected.
     */
    const before = await adminPage.locator('tbody tr').count();

    const reload = adminPage.waitForResponse(
      (response) => response.url().includes('/api/admin/orders?') && response.status() === 200
    );
    await adminPage.getByRole('button', { name: 'Refresh' }).click();
    await reload;

    await expect(adminPage.getByText('Orders refreshed')).toBeVisible();
    await expect(adminPage.locator('tbody tr')).toHaveCount(before);
  });

  adminAuthFixture('sorts the longest-waiting order to the top', async ({ adminPage }) => {
    const [oldest] = await ageingOrders();
    const firstOrder = adminPage.locator('tbody tr').first();
    await expect(firstOrder).toContainText(oldest.number);
    await expect(firstOrder).toContainText(`Waiting ${oldest.days} days`);
  });

  adminAuthFixture('lists every stranded order with its age', async ({ adminPage }) => {
    const ageing = await ageingOrders();
    for (const { number } of ageing) {
      await expect(adminPage.getByRole('link', { name: number })).toBeVisible();
    }
    await expect(adminPage.getByText(/Waiting \d+ days/)).toHaveCount(ageing.length);
  });

  adminAuthFixture('reports booked value excluding cancellations only', async ({ adminPage }) => {
    // The dashboard used to filter `status = 'completed'`, discarding everything shipped.
    const { rows } = await db.query(
      `SELECT sum(o.total_amount) FILTER (WHERE o.status <> 'cancelled') AS booked
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE s.store_slug = 'demo-electronics'`
    );
    const dollars = Math.trunc(Number(rows[0].booked)).toLocaleString('en-US');
    await expect(adminPage.getByText('Booked value')).toBeVisible();
    await expect(adminPage.getByText(`$${dollars}`).first()).toBeVisible();
  });
});

adminAuthFixture.describe('Admin orders — filtering and lookup', () => {
  adminAuthFixture.beforeEach(async ({ adminPage }) => {
    await adminPage.goto('/admin/orders');
    await adminPage.waitForLoadState('networkidle');
  });

  adminAuthFixture('defaults to the orders that need an action', async ({ adminPage }) => {
    // A merchant with ten minutes on a Monday wants the work, not the archive.
    await expect(adminPage.getByRole('radio', { name: 'Needs shipping' })).toBeChecked();
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM orders o JOIN stores s ON s.id = o.store_id
        WHERE s.store_slug = 'demo-electronics' AND o.status IN ('pending', 'processing')`
    );
    await expect(adminPage.locator('tbody tr')).toHaveCount(rows[0].n);
  });

  adminAuthFixture('honours a status deep link from the dashboard', async ({ adminPage }) => {
    await adminPage.goto('/admin/orders?status=cancelled');
    await adminPage.waitForLoadState('networkidle');

    await expect(adminPage.getByRole('radio', { name: 'Cancelled' })).toBeChecked();
    await expect(adminPage.getByText('cancelled').first()).toBeVisible();
  });

  adminAuthFixture('the dashboard warning opens the orders it counted', async ({ adminPage }) => {
    await adminPage.goto('/admin');
    const tile = adminPage.getByRole('link', { name: /^Needs shipping/ });
    const counted = Number(/Needs shipping\s*(\d+)/.exec(await tile.innerText())[1]);
    await adminPage.getByRole('button', { name: 'Open orders' }).click();

    await expect(adminPage).toHaveURL(/status=unshipped&products=active/);
    await expect(adminPage.getByRole('switch', { name: 'Active products only' })).toBeChecked();
    await expect(adminPage.locator('tbody tr')).toHaveCount(counted);
  });

  adminAuthFixture('finds an order by number, for a "where is my package" email', async ({ adminPage }) => {
    const [oldest] = await ageingOrders();
    await adminPage.getByLabel('Search orders').fill(oldest.number);
    await expect(adminPage.getByRole('link', { name: oldest.number })).toBeVisible({ timeout: 15000 });
    await expect(adminPage.locator('tbody tr')).toHaveCount(1);
  });

  adminAuthFixture('shows shipped orders with their tracking numbers', async ({ adminPage }) => {
    // Mantine's SegmentedControl hides the radio input and paints a label over
    // it, so the label is what a user (and Playwright) can actually click.
    await adminPage.getByText('Shipped', { exact: true }).click();
    await adminPage.waitForLoadState('networkidle');

    // 51 of the store's orders carry a tracking number and not one was
    // visible anywhere in the product before this page existed.
    const rows = adminPage.locator('tbody tr');
    await expect(rows.first()).toBeVisible();
    await expect(
      adminPage.getByRole('button', { name: /Copy tracking number/ }).first()
    ).toBeVisible();
  });
});

adminAuthFixture.describe('Admin orders — one order', () => {
  adminAuthFixture('opens a detail view with per-line margin', async ({ adminPage }) => {
    await adminPage.goto('/admin/orders');
    await adminPage.waitForLoadState('networkidle');
    const [oldest] = await ageingOrders();
    const { rows } = await db.query(
      `SELECT sum(oi.quantity * oi.unit_price)::float AS revenue, sum(oi.quantity * oi.unit_cost)::float AS cost
         FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN stores s ON s.id = o.store_id
        WHERE s.store_slug = 'demo-electronics' AND o.order_number = $1`,
      [oldest.number]
    );
    const profit = rows[0].revenue - rows[0].cost;
    await adminPage.getByRole('link', { name: oldest.number }).click();

    await expect(adminPage.locator('h1')).toContainText(oldest.number, { timeout: 20000 });

    await expect(adminPage.getByText('Gross profit')).toBeVisible();
    await expect(adminPage.getByText(`$${Math.trunc(profit).toLocaleString('en-US')}`).first()).toBeVisible();
    await expect(
      adminPage.getByText(`${((profit / rows[0].revenue) * 100).toFixed(1)}% margin on revenue`)
    ).toBeVisible();

    // And the reason this order matters at all.
    await expect(adminPage.getByText(`Unshipped for ${oldest.days} days`)).toBeVisible();
  });
});

adminAuthFixture.describe('Admin orders — failure is visible', () => {
  adminAuthFixture('shows an error rather than an empty list', async ({ adminPage }) => {
    // Same discipline as the coupons page: an empty state is a claim about the
    // data and must never be made on the strength of a 500.
    await adminPage.route('**/api/admin/orders?*', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: 'Internal server error' }),
      })
    );

    await adminPage.goto('/admin/orders');
    await adminPage.waitForLoadState('networkidle');

    await expect(adminPage.getByText('Could not load orders')).toBeVisible();
    await expect(adminPage.getByText('Nothing waiting to ship')).toHaveCount(0);
  });
});
