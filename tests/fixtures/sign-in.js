const { expect } = require('@playwright/test');

const ORIGIN = 'http://localhost:3000';

/** Seeded by `scripts/seed-demo.js`. */
const MERCHANT = 'demo@schmostore.com';
const OTHER_MERCHANT = 'store.owner@example.com';

/**
 * Sign a page's browser context in through the development login.
 *
 * It creates the same session row and cookie a Google sign-in does; only Google is skipped.
 *
 * @param {import('@playwright/test').Page} page - The page to authenticate.
 * @param {string} email - Any address. An unknown one becomes a new account.
 * @param {{ mfa?: boolean }} [options] - `mfa: true` starts with the second step already done.
 * @returns {Promise<string>} Where the app would send them next.
 */
async function signIn(page, email = MERCHANT, { mfa = false } = {}) {
  const response = await page.request.post(`${ORIGIN}/api/auth/dev-login`, {
    headers: { Origin: ORIGIN },
    data: { email, mfa },
  });
  expect(response.status(), 'a 404 means the server was not started with `npm run dev:mock`').toBe(200);
  return (await response.json()).url;
}

module.exports = { MERCHANT, ORIGIN, OTHER_MERCHANT, signIn };
