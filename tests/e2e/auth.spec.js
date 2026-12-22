const { test, expect } = require('@playwright/test');
const { Secret, TOTP } = require('otpauth');
const { ORIGIN, signIn } = require('../fixtures/sign-in');
const { MOCK_KEY } = require('../fixtures/shipstation');

/**
 * Accounts, second factors and the actions they guard, as a merchant meets them.
 *
 * The server's rules are pinned in `src/lib/auth/__tests__`; these prove the screens reach them.
 */

test.setTimeout(120_000);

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
  await page.getByLabel(/API key/i).first().fill(MOCK_KEY);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('heading', { name: 'Pull in your catalog' })).toBeVisible({ timeout: 30_000 });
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
