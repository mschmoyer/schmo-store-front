const { test, expect } = require('@playwright/test');
const { randomUUID } = require('crypto');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { pretendAssistant } = require('../fixtures/mcp-client');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * Letting an assistant into a store, as a merchant meets it: sign in, choose, connect, disconnect.
 *
 * What the server refuses is pinned in `src/lib/auth/oauth/__tests__`; these prove the screens reach it.
 */

test.setTimeout(120_000);

const db = new Pool({ connectionString: databaseUrl() });
const people = [];
const assistants = [];

test.beforeAll(async () => {
  await db.query(
    `INSERT INTO platform_flags (key, enabled) VALUES ('mcp_everyone', TRUE)
     ON CONFLICT (key) DO UPDATE SET enabled = TRUE`
  );
});

test.afterAll(async () => {
  for (const assistant of assistants) await assistant.remove();
  await db.query('DELETE FROM stores WHERE owner_id IN (SELECT id FROM users WHERE email = ANY($1))', [people]);
  await db.query('DELETE FROM users WHERE email = ANY($1)', [people]);
  await db.end();
});

/** An assistant that is taken out again afterwards. */
async function assistant(options) {
  const made = await pretendAssistant(db, options);
  assistants.push(made);
  return made;
}

/** A merchant with stores of these names, not signed in anywhere. */
async function merchant(...storeNames) {
  const email = `consent-${randomUUID().slice(0, 13)}@example.com`;
  people.push(email);
  const { rows } = await db.query(
    `INSERT INTO users (email, first_name, last_name, email_verified) VALUES ($1, 'Cora', 'Consent', TRUE) RETURNING id`,
    [email]
  );
  for (const [index, name] of storeNames.entries()) {
    await db.query(
      `INSERT INTO stores (owner_id, store_name, store_slug, created_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
      [rows[0].id, name, `consent-${randomUUID().slice(0, 13)}`, index]
    );
  }
  return email;
}

test('connect an assistant, refuse it one permission, see it listed, and disconnect it', async ({ page }) => {
  const email = await merchant('Consent Goods');
  const app = await assistant({ name: 'Claude' });
  const asked = app.connect(['orders:read', 'products:read', 'reports:read', 'customers:read']);

  // Signed out, so sign-in comes first and must hand the request back unharmed.
  await page.goto(asked.url);
  await expect(page).toHaveURL(/\/login\?next=/);
  const next = new URL(page.url()).searchParams.get('next');
  const signedIn = await page.request.post(`${ORIGIN}/api/auth/dev-login`, {
    headers: { Origin: ORIGIN },
    data: { email, mfa: true, next },
  });
  const consent = await page.goto(ORIGIN + (await signedIn.json()).url);

  // Framed by another site, "Connect" could be put under something the merchant means to click.
  expect(consent.headers()['x-frame-options']).toBe('DENY');
  expect(consent.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Let “Claude” use your store?');
  const main = page.getByRole('main');
  await expect(main).toContainText('We don’t recognise this app');
  await expect(main).toContainText(app.host);
  await expect(main).toContainText('It runs on this computer');
  await expect(main).toContainText('Consent Goods');
  await expect(page.getByRole('checkbox', { name: /shoppers’ names/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: 'See sales and visitor reports' }).uncheck();
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.waitForURL(`${app.redirectUri}?**`);

  const back = new URL(page.url());
  expect(back.searchParams.get('state')).toBe(asked.state);
  const tokens = await app.exchange(page.url(), asked.verifier);
  expect(tokens.status).toBe(200);
  expect(tokens.scope.split(' ').sort()).toEqual(['offline_access', 'orders:read', 'products:read']);
  expect((await app.call(tokens.access_token, 'tools/list')).status).toBe(200);

  await page.goto(`${ORIGIN}/admin/security`);
  const listed = page.getByRole('list', { name: 'Connected apps' }).getByRole('listitem').first();
  await expect(listed).toContainText('“Claude”', { timeout: 30_000 });
  await expect(listed).toContainText(app.host);
  await expect(listed).toContainText('Not recognised');
  await expect(listed).toContainText('See orders, and mark them as reviewed; See products and stock');
  await expect(listed).not.toContainText('reports');
  await listed.getByRole('button', { name: /^Disconnect/ }).click();
  await expect(page.getByText('None yet.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recent activity' })).toContainText('App disconnected');

  expect((await app.call(tokens.access_token, 'tools/list')).status).toBe(401);
  expect((await app.refresh(tokens.refresh_token)).error).toBe('invalid_grant');
});

test('approving needs a second factor, and backing out of it shares nothing', async ({ page }) => {
  const email = await merchant('Consent Goods');
  const app = await assistant();
  await signIn(page, email);
  await page.goto(app.connect(['orders:read']).url);

  await page.getByRole('button', { name: 'Connect' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set up two-step verification' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Set up two-step verification to continue.');

  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForURL(`${app.redirectUri}?**`);
  expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied');
  const { rows } = await db.query('SELECT 1 FROM mcp_connections WHERE client_id = $1', [app.clientId]);
  expect(rows).toHaveLength(0);
});

test('with several stores, only the current one starts ticked', async ({ page }) => {
  const email = await merchant('First Shop', 'Second Shop');
  const app = await assistant();
  await signIn(page, email, { mfa: true });
  const asked = app.connect(['orders:read']);
  await page.goto(asked.url);

  const stores = page.getByRole('group', { name: 'Which stores?' });
  await expect(stores.getByRole('checkbox', { name: 'First Shop' })).toBeChecked();
  await expect(stores.getByRole('checkbox', { name: 'Second Shop' })).not.toBeChecked();
  await stores.getByRole('checkbox', { name: 'First Shop' }).uncheck();
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Choose at least one store.');

  await stores.getByRole('checkbox', { name: 'Second Shop' }).check();
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.waitForURL(`${app.redirectUri}?**`);
  const { rows } = await db.query(
    `SELECT s.store_name FROM mcp_connections c JOIN mcp_connection_stores cs ON cs.connection_id = c.id
       JOIN stores s ON s.id = cs.store_id WHERE c.client_id = $1`,
    [app.clientId]
  );
  expect(rows).toEqual([{ store_name: 'Second Shop' }]);
});

test('a permission the assistant was just refused starts ticked and is pointed out', async ({ page }) => {
  const email = await merchant('Consent Goods');
  const app = await assistant();
  await signIn(page, email, { mfa: true });
  const first = app.connect(['orders:read']);
  await page.goto(first.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.waitForURL(`${app.redirectUri}?**`);
  const tokens = await app.exchange(page.url(), first.verifier);

  expect((await app.call(tokens.access_token, 'tools/call', { name: 'start_sync', arguments: {} })).status).toBe(403);
  expect((await app.revoke(tokens.refresh_token)).status).toBe(200);
  await page.goto(app.connect(['orders:read', 'products:write', 'sync:run']).url);
  await expect(page.getByRole('checkbox', { name: 'Start a ShipStation sync Just asked for' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Add draft products' })).not.toBeChecked();
});

test('someone new, or with an old link, is told what to do next', async ({ page }) => {
  const app = await assistant();
  const email = `consent-${randomUUID().slice(0, 13)}@example.com`;
  people.push(email);

  // A brand new account goes back to the request, not into the wizard, which would never mention it.
  await page.goto(app.connect(['orders:read']).url);
  const next = new URL(page.url()).searchParams.get('next');
  const signedUp = await page.request.post(`${ORIGIN}/api/auth/dev-login`, {
    headers: { Origin: ORIGIN },
    data: { email, next },
  });
  await page.goto(ORIGIN + (await signedUp.json()).url);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create your store first');
  await expect(page.getByRole('main')).toContainText(email);

  await page.goto(page.url().replace('orders%3Aread', 'orders%3Awrite'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This request has run out');

  await page.goto(`${ORIGIN}/oauth/error?error=invalid_client&error_description=Call+this+number`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This app can’t connect');
  await expect(page.getByRole('main')).not.toContainText('number');
});
