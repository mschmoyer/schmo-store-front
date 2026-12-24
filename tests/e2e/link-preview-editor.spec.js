const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const sharp = require('sharp');

const { databaseUrl } = require('../fixtures/database');
const { signIn } = require('../fixtures/sign-in');

/**
 * A merchant's choices on the link preview page, followed to what an app then reads from the store.
 *
 * Works on the third demo merchant, and puts back what it found.
 */

const THIRD_MERCHANT = 'another.user@example.com';

test.describe.configure({ mode: 'default' });

const db = new Pool({ connectionString: databaseUrl() });
let store;
let before;

test.beforeAll(async () => {
  const stores = await db.query(
    'SELECT s.id, s.store_slug AS slug FROM stores s JOIN users u ON u.id = s.owner_id WHERE u.email = $1',
    [THIRD_MERCHANT],
  );
  store = stores.rows[0];
  const config = await db.query(
    `DELETE FROM store_config WHERE store_id = $1 AND config_key = 'social_preview' RETURNING *`,
    [store.id],
  );
  before = config.rows;
});

test.afterAll(async () => {
  await db.query(`DELETE FROM store_config WHERE store_id = $1 AND config_key = 'social_preview'`, [store.id]);
  await db.query('INSERT INTO store_config SELECT * FROM jsonb_populate_recordset(NULL::store_config, $1::jsonb)', [
    JSON.stringify(before),
  ]);
  await db.end();
});

/** The tags an app reads from the store's home page. */
async function sharedTags(request) {
  const html = await (await request.get(`/store/${store.slug}`)).text();
  const tag = (name) => html.match(new RegExp(`<meta property="og:${name}" content="([^"]*)"`))?.[1];
  return { title: tag('title'), description: tag('description'), image: tag('image') };
}

/** Open the page the way a merchant does, from the Dashboard, and wait for the first card. */
async function open(page) {
  await signIn(page, THIRD_MERCHANT);
  await page.goto('/admin', { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: 'See how your link looks when shared' }).click({ timeout: 60_000 });
  await expect(page.getByText('This is the real picture apps will get.')).toBeVisible({ timeout: 60_000 });
}

const preview = (page) => page.getByRole('img', { name: /^Link preview picture for/ });

/** Save, and wait to be told it worked. */
async function save(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Apps that already showed this link/)).toBeVisible();
}

test('what a merchant writes is on the card at once, and on the shared link once saved', async ({ page, request }) => {
  test.setTimeout(120_000);
  const original = await sharedTags(request);
  await open(page);
  const first = await preview(page).getAttribute('src');

  const drawn = page.waitForResponse((r) => r.url().endsWith('/render') && r.request().postData().includes('Lift heavier'));
  await page.getByLabel('Headline').fill('Lift heavier');
  expect((await drawn).status()).toBe(200);
  await expect(preview(page)).not.toHaveAttribute('src', first);
  await page.getByLabel('Title').fill('Come and lift');
  expect(await sharedTags(request), 'nothing is live before it is saved').toEqual(original);

  await save(page);
  const live = await sharedTags(request);
  expect(live.title).toBe('Come and lift');
  expect(live.description).toBe(original.description);
  expect(live.image, 'a new address, or apps keep the old picture').not.toBe(original.image);

  await page.getByRole('button', { name: 'Reset to automatic' }).click();
  await save(page);
  expect(await sharedTags(request)).toEqual(original);
});

test("a merchant's own artwork is the picture apps get", async ({ page, request }) => {
  test.setTimeout(120_000);
  await open(page);
  await page.getByRole('radio', { name: 'Use my own artwork' }).check();
  await expect(page.getByText('Upload your artwork to see it here.')).toBeVisible();

  const purple = { r: 120, g: 30, b: 200 };
  await page.getByLabel('Choose artwork', { exact: true }).setInputFiles({
    name: 'artwork.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 800, height: 800, channels: 3, background: purple } }).png().toBuffer(),
  });
  await expect(page.getByText('This is the real picture apps will get.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/This picture is 800 px wide/)).toBeVisible();
  await save(page);

  // The upload is now one of the shop's images, ready to use again.
  await page.getByRole('radio', { name: 'Design it for me' }).check();
  await page.getByRole('radio', { name: 'Photo' }).check();
  await page.getByRole('button', { name: 'Choose photo from your images' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /artwork\.png|800 × 800/ }).first().click();
  await expect(page.getByRole('button', { name: 'Replace photo' })).toBeVisible();

  const { image } = await sharedTags(request);
  const { pathname, search } = new URL(image);
  const card = sharp(await (await request.get(pathname + search)).body());
  expect(await card.metadata()).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
  const { channels } = await card.stats();
  Object.values(purple).forEach((value, at) => expect(Math.abs(channels[at].mean - value)).toBeLessThan(6));
});

test('fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();
});
