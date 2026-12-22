const { test: base } = require('@playwright/test');
const { MERCHANT, signIn } = require('./sign-in');

/**
 * Provides a page signed in as the demo merchant, on a rendered dashboard.
 *
 * `E2E_ADMIN_EMAIL` drives a different store.
 */
const adminAuthFixture = base.extend({
  adminPage: async ({ page }, use) => {
    await signIn(page, process.env.E2E_ADMIN_EMAIL || MERCHANT);
    await page.goto('/admin');
    // The shell, not just the URL, so a spec never starts asserting against a half-rendered page.
    await page.waitForSelector('h1:has-text("Dashboard")', { timeout: 20000 });
    await use(page);
  },
});

module.exports = { adminAuthFixture };
