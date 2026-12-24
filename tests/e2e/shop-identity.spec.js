const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const sharp = require('sharp');

const { databaseUrl } = require('../fixtures/database');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * Logo, browser title and icons, from the upload button to the shopper's tab.
 *
 * Works on the third demo merchant and publishes, because a tab title only exists once the shop is
 * live. The rows go back through the database afterwards: a shop that never published shows an older
 * look, and no route can unpublish one.
 */

const THIRD_MERCHANT = 'another.user@example.com';

test.describe.configure({ mode: 'default' });

const db = new Pool({ connectionString: databaseUrl() });
const TABLES = ['storefront_themes', 'published_versions'];

/** @type {{ storeId: string, storeSlug: string, storeName: string, sections: object[] }} */
let original;
/** @type {Record<string, object[]>} The shop's rows as they were, by table. */
const rows = {};

/** Read the signed-in merchant's draft. */
async function loadDraft(page) {
  const response = await page.request.get('/api/admin/storefront-theme');
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data;
}

/** Save a draft, and publish it if asked. */
async function save(page, theme, sections, { publish = false } = {}) {
  const headers = { Origin: ORIGIN };
  const saved = await page.request.put('/api/admin/storefront-theme', { headers, data: { theme, sections } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  if (!publish) return;
  const live = await page.request.post('/api/admin/storefront-theme/publish', { headers });
  expect(live.ok(), await live.text()).toBeTruthy();
}

/** What a page tells the browser about itself. */
const head = (page) =>
  page.evaluate(() => {
    const all = (selector, name) => [...document.querySelectorAll(selector)].map((node) => node.getAttribute(name));
    return {
      title: document.title,
      icons: all('link[rel="icon"]', 'href'),
      apple: all('link[rel="apple-touch-icon"]', 'href'),
      canonical: all('link[rel="canonical"]', 'href'),
      metas: all('head meta', 'content').join('\n'),
    };
  });

/** Fetch an icon and return what kind of image it really is. */
async function decode(page, url) {
  const response = await page.request.get(url);
  expect(response.ok(), url).toBeTruthy();
  const { format, width, height } = await sharp(await response.body()).metadata();
  return { format, width, height };
}

/** Upload a wide, see-through logo and return its address. */
async function uploadLogo(page) {
  const buffer = await sharp({
    create: { width: 600, height: 200, channels: 4, background: { r: 20, g: 90, b: 200, alpha: 0.6 } },
  }).png().toBuffer();
  const response = await page.request.post('/api/admin/media', {
    headers: { Origin: ORIGIN },
    multipart: { files: { name: 'logo.png', mimeType: 'image/png', buffer } },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.text()).match(/\/api\/media\/[0-9a-f-]{36}/)[0];
}

test.beforeEach(async ({ page }) => {
  await signIn(page, THIRD_MERCHANT);
  if (original) return;
  for (const table of TABLES) {
    const { rows: found } = await db.query(
      `SELECT to_jsonb(t) AS row FROM ${table} t JOIN stores s ON s.id = t.store_id JOIN users u ON u.id = s.owner_id WHERE u.email = $1`,
      [THIRD_MERCHANT],
    );
    rows[table] = found.map(({ row }) => row);
  }
  original = await loadDraft(page);
});

test.afterAll(async () => {
  if (original) {
    for (const table of TABLES) {
      await db.query(`DELETE FROM ${table} WHERE store_id = $1`, [original.storeId]);
      await db.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [
        JSON.stringify(rows[table]),
      ]);
    }
  }
  await db.end();
});

test('a shop that has set nothing shows its own initial, on every page and its blog', async ({ page }) => {
  await save(page, { preset: 'bloom' }, original.sections, { publish: true });

  for (const path of [`/store/${original.storeSlug}`, `/store/${original.storeSlug}/products`, `/blog/${original.storeSlug}`]) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const shop = await head(page);
    expect(shop.title, path).toContain(original.storeName);
    expect(shop.title, path).not.toContain('RebelShops');
    expect(shop.metas, path).not.toMatch(/RebelShops|og-image/);
    expect(shop.canonical, path).toEqual([expect.stringMatching(new RegExp(`${path}$`))]);
    expect([...shop.icons, ...shop.apple], path).toHaveLength(3);
    for (const url of [...shop.icons, ...shop.apple]) {
      expect(url).toContain(`letter=${original.storeName[0].toUpperCase()}`);
    }
    expect(await decode(page, shop.icons[0])).toEqual({ format: 'png', width: 32, height: 32 });
    expect(await decode(page, shop.apple[0])).toEqual({ format: 'png', width: 180, height: 180 });
  }

  // Ours stays on our own pages.
  await page.goto('/pricing', { waitUntil: 'domcontentloaded' });
  expect((await head(page)).icons.join()).toContain('/icon?');
});

test('a merchant names their tab in the editor, and shoppers see it once it is published', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const logo = await uploadLogo(page);
  await save(page, { preset: 'bloom' }, original.sections, { publish: true });

  await page.goto('/admin/design', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading your storefront…')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('tab', { name: 'Theme' }).click();
  await page.getByRole('button', { name: /^Logo and icons/ }).click();

  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.request().postData()?.includes('Lifts and lanterns'),
  );
  await page.getByLabel('Browser tab title').fill('Lifts and lanterns');
  await expect(page.getByTestId('sample-tab')).toContainText('Lifts and lanterns');
  expect((await saved).ok()).toBeTruthy();

  const draft = await loadDraft(page);
  expect(draft.theme.identity).toEqual({ title: 'Lifts and lanterns' });
  await page.goto(`/store/${original.storeSlug}`, { waitUntil: 'domcontentloaded' });
  expect((await head(page)).title, 'a draft stays out of the live shop').not.toContain('lanterns');

  await save(
    page,
    { ...draft.theme, identity: { ...draft.theme.identity, logo, icon: logo, showName: false } },
    original.sections,
    { publish: true },
  );
  await page.goto(`/store/${original.storeSlug}`, { waitUntil: 'domcontentloaded' });
  const live = await head(page);
  expect(live.title).toBe('Lifts and lanterns');
  expect(live.icons[0]).toBe(`${logo}?icon=32`);
  expect(await decode(page, live.icons[0])).toEqual({ format: 'png', width: 32, height: 32 });
  // iOS paints see-through pixels black, so the home-screen icon may not have any.
  const home = await page.request.get(live.apple[0]);
  expect((await sharp(await home.body()).stats()).isOpaque).toBe(true);

  // The logo alone still says whose shop it is.
  const brand = page.getByRole('banner').getByRole('link', { name: original.storeName, exact: true });
  await expect(brand.locator('img')).toHaveJSProperty('naturalWidth', 600);
  await expect(brand).toHaveText('');

  await page.goto(`/store/${original.storeSlug}/products`, { waitUntil: 'domcontentloaded' });
  expect((await head(page)).title).toMatch(new RegExp(` · ${original.storeName}$`));
});

test('the icon addresses draw only what a shop asks for', async ({ page }) => {
  const status = async (url) => (await page.request.get(url)).status();
  const logo = await uploadLogo(page);
  expect(await status('/api/shop-icon?size=32&letter=F&ground=112233&ink=ffffff')).toBe(200);
  expect(await status('/api/shop-icon?size=32&letter=&ground=112233&ink=ffffff')).toBe(200);
  expect(await status('/api/shop-icon?size=4000&letter=F&ground=112233&ink=ffffff')).toBe(400);
  expect(await status('/api/shop-icon?size=32&letter=FF&ground=112233&ink=ffffff')).toBe(400);
  expect(await status('/api/shop-icon?size=32&letter=F&ground=red&ink=ffffff')).toBe(400);
  expect(await status(`${logo}?icon=4000`)).toBe(400);
  expect(await status(`${logo}?icon=180&on=url(x)`)).toBe(400);
  expect(await status(logo)).toBe(200);
});
