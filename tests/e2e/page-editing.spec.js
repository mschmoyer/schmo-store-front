const { test, expect } = require('@playwright/test');

const { ORIGIN, OTHER_MERCHANT, signIn } = require('../fixtures/sign-in');

/**
 * A custom page, from a template to the shopper and back from a bad publish.
 *
 * Works on the second demo merchant's shop. It publishes only pages it creates, deletes them, and
 * puts the shop-wide draft back.
 */

const STORE = '/store/artisan-craft';
const TITLE = 'About us, by the robot';
const SLUG = 'about-us-by-the-robot';
const OTHER_SLUG = 'second-page-by-the-robot';

// In order, because they share a shop; not `serial`, so one failure does not hide the rest.
test.describe.configure({ mode: 'default' });

/** @type {{ theme: object, sections: object[], navigation: object }} */
let original;

/** Call an admin endpoint as the signed-in merchant. */
const api = (page, method, path, data) =>
  page.request.fetch(path, { method, headers: { Origin: ORIGIN }, data });

/** Read the shop-wide draft. */
const loadDraft = async (page) =>
  (await (await api(page, 'GET', '/api/admin/storefront-theme')).json()).data;

/** Wait until the preview has rendered and answered. */
async function previewReady(page) {
  await expect(page.locator('iframe')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Loading your storefront…')).toBeHidden({ timeout: 60_000 });
}

/** Give the page's first text section a heading, and wait until the server has it. */
async function writeHeading(page, words) {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().endsWith(`/api/admin/pages/${SLUG}`) &&
      (response.request().postData() ?? '').includes(words),
  );
  await page.getByLabel('Heading', { exact: true }).fill(words);
  expect((await saved).ok()).toBeTruthy();
}

test.beforeEach(async ({ page }) => {
  await signIn(page, OTHER_MERCHANT);
  original ??= await loadDraft(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page, OTHER_MERCHANT);
  for (const slug of [SLUG, OTHER_SLUG]) await api(page, 'DELETE', `/api/admin/pages/${slug}`);
  if (original) {
    const { theme, sections, navigation } = original;
    await api(page, 'PUT', '/api/admin/storefront-theme', { theme, sections, navigation });
  }
  await page.close();
});

test('create, edit, preview, publish, and go back from a bad publish', async ({ page }) => {
  test.setTimeout(180_000);
  const preview = page.frameLocator('iframe');

  await page.goto('/admin/pages');
  await page
    .getByRole('button', { name: 'Use this' })
    .first()
    .click({ timeout: 60_000 });
  await page.getByRole('textbox', { name: 'Page title' }).fill(TITLE);
  await page.getByRole('textbox', { name: 'URL' }).fill(SLUG);
  await page.getByRole('button', { name: 'Create as draft' }).click();
  await page.getByRole('link', { name: `Edit ${TITLE}` }).click();

  await previewReady(page);
  await expect(page).toHaveURL(new RegExp(`page=${SLUG}`));
  await expect(page.getByText('Not published', { exact: true })).toBeVisible();

  // Clicking a section in the preview opens it in the rail.
  const section = preview.locator('[data-section-id^="rich-text"]').first();
  await section.click();
  await writeHeading(page, 'Made by hand in Leeds');
  await expect(section).toContainText('Made by hand in Leeds', { timeout: 20_000 });

  // A draft is not the shop.
  expect((await page.request.get(`${STORE}/pages/${SLUG}`)).status()).toBe(404);

  await page.getByRole('button', { name: 'Publish page' }).click();
  await expect(page.getByRole('dialog')).toContainText(`Puts "${TITLE}" on your shop`);
  await page.getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByText(`"${TITLE}" is live`)).toBeVisible();

  const shopper = await page.context().newPage();
  await shopper.goto(`${STORE}/pages/${SLUG}`);
  await expect(shopper.getByText('Made by hand in Leeds')).toBeVisible();

  await previewReady(page);
  await writeHeading(page, 'Oops');
  await page.getByRole('button', { name: 'Publish changes' }).click();
  await page.getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByRole('button', { name: 'Published', exact: true })).toBeDisabled();
  await shopper.reload();
  await expect(shopper.getByText('Oops')).toBeVisible();

  // Two clicks from the open list: Restore, which only touches the draft, then Publish.
  await page.getByRole('button', { name: 'Version history' }).click();
  await expect(page.getByRole('list', { name: 'Published versions' }).getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: /^Restore the version/ }).click();
  await expect(page.getByText('Restored to your draft.')).toBeVisible();
  await expect(section).toContainText('Made by hand in Leeds', { timeout: 20_000 });
  await shopper.reload();
  await expect(shopper.getByText('Oops')).toBeVisible();

  await page.getByRole('button', { name: 'Publish this version' }).click();
  await expect(page.getByText('Restored to your draft.')).toBeHidden();
  await shopper.reload();
  await expect(shopper.getByText('Made by hand in Leeds')).toBeVisible();
  await shopper.close();
});

test('switching pages saves the edit first and keeps each page’s sections its own', async ({ page }) => {
  test.setTimeout(120_000);
  const sections = [
    { id: 'rich-text-1', type: 'rich-text', enabled: true, settings: { heading: 'Second page' } },
  ];
  const created = await api(page, 'POST', '/api/admin/pages', {
    slug: OTHER_SLUG,
    title: 'Second page',
    sections,
  });
  expect(created.status(), await created.text()).toBe(201);
  const home = (await loadDraft(page)).sections;

  await page.goto(`/admin/design?page=${OTHER_SLUG}`);
  await previewReady(page);
  await page.getByRole('button', { name: /^Page details/ }).click();
  await page.getByLabel('Page title').fill('Renamed just now');

  // Straight away, well inside the autosave delay.
  await page.getByRole('button', { name: /Switch page$/ }).click();
  await page.getByRole('menuitem', { name: 'Home page' }).click();
  await expect(page).toHaveURL(/\/admin\/design$/);
  await expect(page.getByRole('button', { name: /^Editing Home page/ })).toBeVisible();
  await previewReady(page);
  expect(
    await page.$$eval('[data-section-row]', (rows) => rows.map((row) => row.dataset.sectionRow)),
  ).toEqual(home.map((section) => section.id));

  await page.goBack();
  await expect(page.getByRole('button', { name: /^Editing Renamed just now/ })).toBeVisible();
  await expect(page.locator('[data-section-row]')).toHaveCount(1);
  expect((await loadDraft(page)).sections).toEqual(home);
});
