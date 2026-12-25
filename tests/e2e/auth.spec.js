const { test, expect } = require('@playwright/test');
const { Secret, TOTP } = require('otpauth');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { ORIGIN, signIn } = require('../fixtures/sign-in');
const { MOCK_KEY, connectWithKey } = require('../fixtures/shipstation');

/**
 * Accounts, second factors and the actions they guard, as a merchant meets them.
 *
 * The server's rules are pinned in `src/lib/auth/__tests__`; these prove the screens reach them.
 */

test.setTimeout(120_000);

const db = new Pool({ connectionString: databaseUrl() });
test.afterAll(() => db.end());

const newEmail = () => `auth-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@example.com`;
const code = (secret, steps = 0) =>
  new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: Date.now() + steps * 30_000 });

/** Create an account with a store, so the admin will open. */
async function newMerchant(page) {
  const email = newEmail();
  await signIn(page, email);
  await page.request.get(`${ORIGIN}/api/onboarding/account`);
  await page.goto('/create-store');
  await page.getByLabel('Store name').fill(`Auth Shop ${email.slice(5, 16)}`);
  await expect(page.getByLabel('Store address')).not.toHaveValue('', { timeout: 20_000 });
  await page.getByRole('button', { name: /^Continue$/ }).click();
  await expect(page.getByRole('heading', { name: 'Connect ShipStation' })).toBeVisible({ timeout: 30_000 });
  return email;
}

/** Connect ShipStation during signup, which needs no second step. */
async function connectShipStation(page) {
  await connectWithKey(page);
  await expect(page.getByRole('heading', { name: 'Pull in your catalog' })).toBeVisible({ timeout: 30_000 });
}

/** Make a user's sign-in look too old to add a first factor with. */
const ageSignIn = (email) =>
  db.query(
    `UPDATE auth_sessions SET created_at = now() - interval '1 hour'
      WHERE user_id = (SELECT id FROM users WHERE email = $1)`,
    [email]
  );

/** Set up an authenticator app on `/admin/security` and return its key. */
async function setUpApp(page) {
  await page.goto('/admin/security');
  await page.getByRole('button', { name: 'Set up app' }).click();
  const key = page.getByLabel('Setup key');
  await expect(key).toBeVisible({ timeout: 20_000 });
  await expect(page.getByAltText(/QR code/)).toBeVisible();
  const secret = (await key.innerText()).trim();
  await page.getByLabel('Six-digit code').fill(code(secret, -1));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible();
  return secret;
}

test('the sign-in page has no password field and explains a refused sign-in', async ({ page }) => {
  await page.goto('/login?error=different_google_account');
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('different Google account');
});

test('replacing a ShipStation key needs a second step, and setting one up unblocks it', async ({ page }) => {
  const email = await newMerchant(page);

  // Connecting for the first time is part of signing up, so it must not ask.
  await connectShipStation(page);
  await page.getByRole('button', { name: 'Start sync' }).click();
  await expect(page.getByRole('heading', { name: 'Style it and publish' })).toBeVisible({ timeout: 30_000 });

  const replace = () =>
    page.request.post(`${ORIGIN}/api/admin/integrations/shipstation`, {
      headers: { Origin: ORIGIN },
      data: { apiKey: MOCK_KEY },
    });
  expect((await (await replace()).json()).code).toBe('MFA_ENROLL_REQUIRED');

  const secret = await setUpApp(page);
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
  expect((await (await replace()).json()).code).toBeUndefined();

  // A second browser is signed in but has not done the second step.
  await signIn(page, email);
  expect((await (await replace()).json()).code).toBe('MFA_REQUIRED');

  await page.goto('/admin/security');
  await page.getByRole('button', { name: 'Create new codes' }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Create new codes' }).click();
  const prompt = page.getByRole('dialog');
  await expect(prompt.getByText('Confirm it’s you')).toBeVisible({ timeout: 20_000 });
  await prompt.getByLabel('Authenticator or backup code').fill('000000');
  await prompt.getByRole('button', { name: 'Verify' }).click();
  await expect(prompt.getByRole('alert')).toBeVisible();
  await prompt.getByLabel('Authenticator or backup code').fill(code(secret, 1));
  await prompt.getByRole('button', { name: 'Verify' }).click();
  // The original request went through without being asked for again.
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible({ timeout: 20_000 });
});

test('a tested ShipStation key is saved after setting up two-step verification, without typing it again', async ({ page }) => {
  await newMerchant(page);
  await connectShipStation(page);
  await page.goto('/admin/integrations');
  await expect(page.getByText('Your connection is good')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Use a new key' }).click();

  const key = page.getByLabel(/ShipStation API key/);
  await key.fill(MOCK_KEY);
  await page.getByRole('button', { name: 'Test connection' }).click();

  // Backing out keeps the key on the page, and says plainly that it went nowhere.
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Your new ShipStation key isn’t saved yet/)).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(dialog).toBeHidden();
  const refused = page.getByRole('form', { name: 'Use a new key' }).getByRole('alert');
  await expect(refused).toContainText('Not saved');
  await expect(refused).toContainText('Your store is still using the key you saved before');
  await expect(key).toHaveValue(MOCK_KEY);

  await page.getByRole('button', { name: 'Try again' }).click();
  await dialog.getByRole('button', { name: 'Use an authenticator app' }).click();
  const secret = (await dialog.getByLabel('Setup key').innerText()).trim();
  await dialog.getByLabel('Six-digit code').fill(code(secret));
  const saved = page.waitForResponse(
    (response) => response.url().endsWith('/api/admin/integrations') && response.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: 'Turn on' }).click();
  await expect(dialog.getByRole('list', { name: 'Backup codes' }).getByRole('listitem')).not.toHaveCount(0);
  await dialog.getByRole('button', { name: 'I’ve saved them' }).click();

  expect((await saved).status()).toBe(200);
  expect((await saved).request().postDataJSON().apiKey).toBe(MOCK_KEY);
  // ShipStation delivers only to https, so from here it cannot be subscribed, and the card has to say so.
  await expect(page.getByText('Connected, but tracking may be slower')).toBeVisible();
  await expect(key).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/integrations$/);

  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText(/We read 5 products/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Your connection is good')).toBeVisible({ timeout: 30_000 });
});

test('an old sign-in is asked for before setup, in a dialog that can be reached', async ({ page }) => {
  const email = await newMerchant(page);
  await connectShipStation(page);
  await ageSignIn(email);

  await page.goto('/admin/integrations');
  await page.getByRole('button', { name: 'Use a new key' }).click({ timeout: 30_000 });
  await expect(page.getByText('Set up two-step verification before you change your ShipStation connection')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/do it before you type anything here/)).toBeVisible();
  await page.getByLabel(/ShipStation API key/).fill(MOCK_KEY);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('dialog').getByText(/isn’t saved, and signing in leaves this page/)).toBeVisible();

  // Google is not configured here, so what matters is where it is told to come back to.
  const asked = page.waitForRequest(/\/api\/auth\/google$/);
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  expect((await asked).postDataJSON().next).toBe('/admin/integrations?two-step=setup');

  // Coming back freshly signed in reopens setup. The page asks before dropping the unsaved key.
  page.on('dialog', (prompt) => prompt.accept());
  await signIn(page, email);
  await page.goto('/admin/integrations?two-step=setup');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Use an authenticator app' })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/admin\/integrations$/);

  // On the security page the same question used to open behind the authenticator dialog.
  await ageSignIn(email);
  await page.goto('/admin/security?next=/platform');
  await page.getByRole('button', { name: 'Set up app' }).click();
  const again = page.waitForRequest(/\/api\/auth\/google$/);
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  expect((await again).postDataJSON().next).toBe('/admin/security?next=/platform');
});

test('a passkey can be added and used', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const email = newEmail();
  await signIn(page, email);
  await page.goto('/admin/security');
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/^Passkey: /)).toBeVisible();

  await signIn(page, email);
  await page.goto('/admin/security');
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Create new codes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Use a passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible({ timeout: 20_000 });
});

test('a lost device can be signed out, and a copied cookie stops working', async ({ page, browser }) => {
  const email = newEmail();
  const other = await browser.newContext({ baseURL: ORIGIN });
  const lost = await other.newPage();
  await signIn(lost, email);
  await signIn(page, email);

  await page.goto('/admin/security');
  await page.getByRole('button', { name: 'Sign out all others' }).click();
  await expect(page.getByRole('list', { name: 'Signed-in devices' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Recent activity' })).toContainText('All other sessions were ended');

  expect((await lost.request.get('/api/admin/auth/verify')).status()).toBe(401);
  await other.close();

  const copied = await page.context().cookies();
  await page.request.post(`${ORIGIN}/api/auth/logout`, { headers: { Origin: ORIGIN } });
  const thief = await browser.newContext({ baseURL: ORIGIN });
  await thief.addCookies(copied);
  expect((await thief.request.get('/api/admin/auth/verify')).status()).toBe(401);
  await thief.close();
});

test('endpoints that once let anyone write are gone', async ({ request }) => {
  for (const path of ['/api/orders', '/api/stores/create', '/api/auth/login', '/api/admin/auth/login']) {
    expect((await request.post(path, { data: {} })).status(), path).toBe(404);
  }
});
