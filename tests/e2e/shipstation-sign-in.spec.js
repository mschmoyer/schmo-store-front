const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * Connecting ShipStation by signing in, through a stand-in for ShipStation's own page. The rules are
 * pinned in `src/lib/shipstation/__tests__/signIn.test.ts`; this proves the round trip works in a browser,
 * session cookie included.
 *
 * Signing in is a platform-wide switch, off by default, so this turns it on and puts back what it found.
 */

test.setTimeout(120_000);

const db = new Pool({ connectionString: databaseUrl() });
const setSignIn = (enabled) =>
  db.query(`UPDATE platform_flags SET enabled = $1 WHERE key = 'shipstation_sign_in'`, [enabled]);
let found = false;

test.beforeAll(async () => {
  const { rows } = await db.query(`SELECT enabled FROM platform_flags WHERE key = 'shipstation_sign_in'`);
  found = rows[0].enabled;
  await setSignIn(true);
});
test.afterAll(async () => {
  await setSignIn(found);
  await db.end();
});

test('a merchant connects by signing in, imports, and is asked to reconnect when it ends', async ({ page }) => {
  const email = `connect-${randomUUID().slice(0, 8)}@example.com`;
  await signIn(page, email);
  await page.request.get(`${ORIGIN}/api/onboarding/account`);
  await page.goto('/create-store');
  await page.getByLabel('Store name').fill(`Connect Shop ${email.slice(8, 16)}`);
  await expect(page.getByLabel('Store address')).not.toHaveValue('', { timeout: 20_000 });
  await page.getByRole('button', { name: /^Continue$/ }).click();

  const connect = page.getByRole('button', { name: 'Connect with ShipStation' });
  await expect(connect).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel(/API key/i)).toHaveCount(0);

  await connect.click();
  await page.getByRole('link', { name: 'Deny' }).click();
  await expect(page.getByText('You chose not to approve RebelShops')).toBeVisible({ timeout: 30_000 });

  await connect.click();
  await page.getByRole('link', { name: 'Approve' }).click();
  await expect(page.getByRole('heading', { name: 'Pull in your catalog' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Start sync' }).click();
  await expect(page.getByRole('heading', { name: 'Style it and publish' })).toBeVisible({ timeout: 30_000 });

  const { rows } = await db.query(
    `SELECT s.id, i.api_key_encrypted, i.oauth_connected_at,
            (SELECT count(*)::int FROM products p WHERE p.store_id = s.id AND p.base_price > 0) AS priced
       FROM stores s JOIN users u ON u.id = s.owner_id JOIN store_integrations i ON i.store_id = s.id
      WHERE u.email = $1`,
    [email]
  );
  expect(rows[0]).toMatchObject({ api_key_encrypted: null, oauth_connected_at: expect.any(Date), priced: 5 });

  await page.goto('/admin/integrations');
  await expect(page.getByText('Your connection is good')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel(/ShipStation API key/)).toHaveCount(0);

  await page.goto('/admin/products');
  await page.getByRole('button', { name: 'Sync from ShipStation', exact: true }).click();
  await expect(page.getByText('Sync finished')).toBeVisible({ timeout: 30_000 });
  await page.goto('/admin/integrations');

  await db.query('UPDATE store_integrations SET oauth_rejected_at = now() WHERE store_id = $1', [rows[0].id]);
  await page.reload();
  await expect(page.getByText('ShipStation has signed you out')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Reconnect ShipStation' })).toBeVisible();
});
