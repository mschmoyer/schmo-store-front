/**
 * The platform-operator door in the merchant sidebar.
 *
 * Two things are under test and they are not the same thing:
 *
 * 1. **The link.** `users.is_admin` reaches the merchant shell through
 *    `/api/admin/auth/verify` (a fresh database read on every verify, never the session) and
 *    `AdminContext`, and `AdminNav` draws "View Site Admin" in the sidebar footer when it is set.
 * 2. **The refusal.** Not drawing the link is *not* access control. `/platform` and every
 *    `/api/platform/*` route re-check `users.is_admin` server-side, so a merchant who types the
 *    URL gets refused rather than served another tenant's data. That is asserted here as a
 *    negative — no cross-tenant store name on the page — rather than against a copy string this
 *    spec invented, because the `/platform` page is owned elsewhere and its wording is not a
 *    contract.
 *
 * Operators need a second factor every twelve hours; `mfa: true` starts with that done, and the last
 * test covers what happens without it.
 */

import { test, expect, type Page } from '@playwright/test';
import { OTHER_MERCHANT, signIn } from '../fixtures/sign-in';

/** Created by `npm run dev-local`, on a local database only. Owns no store. */
const OPERATOR = 'operator@rebelshops.test';

/** A seeded merchant who owns a store and is *not* a platform operator. */
const MERCHANT = OTHER_MERCHANT;

/**
 * Seeded store names belonging to tenants other than {@link MERCHANT}'s own (Fernwood Goods).
 * Any of these appearing on a page the non-admin merchant loaded is a cross-tenant leak.
 */
const OTHER_TENANT_STORE_NAMES = ['Basecamp Audio', 'Ironline Fitness'];

/**
 * Wording a refusal page might plausibly use, in any of its likely forms.
 *
 * `not a platform operator` is the copy that actually shipped, and its absence here failed this
 * test against a gate that was working perfectly — the page refused, named the signed-in account,
 * and leaked nothing. Worth stating plainly, because the temptation on a red security test is to
 * assume the security is broken: the assertion that matters is the one above it, that no other
 * tenant's data appears. This one only checks that the refusal is *legible to a human*, so it has
 * to know the vocabulary a human would actually be shown.
 */
const REFUSAL_PATTERN =
  /403|forbidden|not authori|unauthori|access denied|no access|permission|admin only|sign in|not a platform operator|operator access/i;

/**
 * Sign in and wait for the merchant shell to render.
 *
 * @param page - The Playwright page to drive.
 * @param email - A seeded user who owns a store.
 * @returns Resolves once `/admin` has rendered its dashboard heading.
 */
async function openAdmin(page: Page, email: string): Promise<void> {
  await signIn(page, email);
  await page.goto('/admin');
  await page.waitForSelector('h1:has-text("Dashboard")', { timeout: 20000 });
}

test.describe('Platform admin door', () => {
  // Each test compiles several dev-mode routes on first request; the default 30s budget expires
  // for reasons that have nothing to do with the navigation being tested.
  test.setTimeout(120000);

  test('a platform admin sees View Site Admin in the sidebar footer and it opens /platform', async ({
    page,
  }) => {
    await signIn(page, OPERATOR, { mfa: true });
    // The operator has no store, and /admin/security is the one admin page that does without.
    await page.goto('/admin/security');

    const adminLink = page.getByRole('link', { name: 'View Site Admin' });
    await expect(adminLink).toBeVisible({ timeout: 20000 });

    // It belongs in the footer, alongside "View store" and "Sign out" — not in the grouped nav.
    const footer = page.locator('[class*="navFooter"]');
    await expect(footer.getByRole('link', { name: 'View Site Admin' })).toBeVisible();

    // It has to stand out from the rest: a fill of its own, and still readable.
    const [fill, ink] = await adminLink.evaluate((node) => {
      const label = node.querySelector('.mantine-NavLink-label') as HTMLElement;
      return [getComputedStyle(node).backgroundColor, getComputedStyle(label).color];
    });
    expect(fill).toBe('rgb(124, 58, 237)');
    expect(ink).toBe('rgb(255, 255, 255)');

    await adminLink.click();
    await page.waitForURL(/\/platform/, { timeout: 30000 });
    await expect(page).toHaveURL(/\/platform/);

    // The door has to open onto the console, not onto Next's not-found page.
    await expect(page.getByText(/this page could not be found/i)).toHaveCount(0);
  });

  test('a merchant who is not a platform admin is not shown View Site Admin', async ({ page }) => {
    await openAdmin(page, MERCHANT);

    // Sign out proves the footer itself rendered, so the absence below is the item missing rather
    // than the nav never having drawn.
    await expect(page.getByRole('button', { name: /Sign out/ })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('link', { name: 'View Site Admin' })).toHaveCount(0);
    // By address too, so renaming the item cannot hide it from this test.
    await expect(page.locator('a[href^="/platform"]')).toHaveCount(0);
  });

  test('a merchant who is not a platform admin is refused at /platform', async ({ page }) => {
    await openAdmin(page, MERCHANT);

    const response = await page.goto('/platform');
    const status = response?.status() ?? 0;

    /*
     * Wait for the access decision, not merely for the document.
     *
     * The gate is client-side: the shell renders, calls `/api/admin/auth/verify`, and only then
     * knows whether to draw the console or the refusal. Reading `body` at `domcontentloaded`
     * sampled the page mid-decision — the assertion below saw an empty shell, reported "no refusal
     * in the page", and pointed at a security gate that was in fact working correctly. A test that
     * cries wolf about authorisation is worse than no test, because the first instinct on seeing it
     * red is to go looking for a hole that isn't there.
     *
     * `networkidle` is the honest wait here: the decision is gated on a fetch completing.
     */
    await page.waitForLoadState('networkidle');

    const bodyText = await page.locator('body').innerText();

    // The assertion that matters: whatever this page decides to render, it is not another
    // tenant's data.
    for (const storeName of OTHER_TENANT_STORE_NAMES) {
      expect(
        bodyText.toLowerCase(),
        `/platform leaked the store "${storeName}" to a non-admin merchant`,
      ).not.toContain(storeName.toLowerCase());
    }

    // And it actively refuses, by whichever mechanism the page owner chose: an error status, a
    // redirect away from /platform, or an access message rendered in place.
    const stayedOnPlatform = new URL(page.url()).pathname.startsWith('/platform');
    const refusedInPage = REFUSAL_PATTERN.test(bodyText);

    expect(
      status >= 400 || !stayedOnPlatform || refusedInPage,
      `/platform served a non-admin merchant a ${status} at ${page.url()} with no refusal in the page`,
    ).toBeTruthy();
  });

  test('an operator without a second factor gets no console and no data', async ({ page }) => {
    await signIn(page, OPERATOR);
    await page.goto('/platform');
    await expect(page.getByRole('heading', { name: 'Two-step verification required' })).toBeVisible({ timeout: 20000 });

    const response = await page.request.get('/api/platform/customers');
    expect(response.status()).toBe(403);
    expect((await response.json()).data).toBeUndefined();
  });
});
