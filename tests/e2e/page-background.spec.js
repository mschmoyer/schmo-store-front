const { test, expect } = require('@playwright/test');
const sharp = require('sharp');

const { paintedContrast } = require('../fixtures/painted-contrast');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * The page background image, from the upload button to the shopper.
 *
 * Works on the third demo merchant's draft and puts it back. Nothing here publishes, which is also
 * what lets the first test check that a draft stays out of the live shop.
 */

const THIRD_MERCHANT = 'another.user@example.com';
const DESKTOP = { width: 1280, height: 900 };
const MOBILE = { width: 390, height: 844 };

const SECTIONS = [
  { id: 'hero-1', type: 'hero', enabled: true, settings: { layout: 'minimal', heading: 'On the page', eyebrow: 'Eyebrow', subheading: 'Supporting words.', primaryLabel: 'Shop', primaryHref: '/products', secondaryLabel: 'About', secondaryHref: '/products' } },
  { id: 'products-1', type: 'featured-collection', enabled: true, settings: {} },
  { id: 'faq-1', type: 'faq', enabled: true, settings: {} },
];

// In order, because they share a draft; not `serial`, so one failure does not hide the rest.
test.describe.configure({ mode: 'default' });

/** @type {{ theme: object, sections: object[] }} */
let original;

/** Read the signed-in merchant's draft. */
async function loadDraft(page) {
  const response = await page.request.get('/api/admin/storefront-theme');
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  return body.data ?? body;
}

/** Send a draft and return the raw response. */
const putDraft = (page, data) =>
  page.request.put('/api/admin/storefront-theme', { headers: { Origin: ORIGIN }, data });

/** Save a theme over the test sections and return the URL that previews it. */
async function draft(page, theme, path = '') {
  const response = await putDraft(page, { theme, sections: SECTIONS });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { storeSlug, previewToken } = await loadDraft(page);
  return `/store/${storeSlug}${path}?preview=${previewToken}`;
}

/**
 * Hard black and white bars: the worst picture for light text and for dark, in one.
 * @param {number} [turn] - Degrees to rotate them by.
 */
const harshImage = (turn = 0) =>
  sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#fff"/>' +
        Array.from({ length: 8 }, (_, i) => `<rect x="${i * 100}" width="50" height="600"/>`).join('') +
        '</svg>',
    ),
  )
    .rotate(turn)
    .png()
    .toBuffer();

/** Put the harsh image in the merchant's library and return its URL. */
async function uploadHarshImage(page, turn) {
  const response = await page.request.post('/api/admin/media', {
    headers: { Origin: ORIGIN },
    multipart: { files: { name: 'bars.png', mimeType: 'image/png', buffer: await harshImage(turn) } },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.text()).match(/\/api\/media\/[0-9a-f-]{36}/)[0];
}

/** The computed style of the layer the image hangs on. */
const layer = (scope) =>
  scope.locator('.storefront').evaluate((node) => {
    const { content, position, backgroundImage, backgroundSize } = getComputedStyle(node, '::before');
    return { content, position, backgroundImage, backgroundSize };
  });

test.beforeEach(async ({ page }) => {
  await signIn(page, THIRD_MERCHANT);
  original ??= await loadDraft(page);
});

test.afterAll(async ({ browser }) => {
  if (!original) return;
  const page = await browser.newPage();
  await signIn(page, THIRD_MERCHANT);
  await putDraft(page, { theme: original.theme, sections: original.sections });
  await page.close();
});

test('an uploaded image repaints the preview, persists, and matches the storefront', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const url = await draft(page, { preset: 'studio' });
  await page.goto('/admin/design', { waitUntil: 'domcontentloaded' });

  const preview = page.frameLocator('iframe');
  const openPanel = async () => {
    await expect(preview.locator('h1')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Loading your storefront…')).toBeHidden({ timeout: 60_000 });
    await page.getByRole('tab', { name: 'Theme' }).click();
    await page.getByRole('button', { name: /^Background image/ }).click();
  };
  await openPanel();
  expect((await layer(preview)).content).toBe('none');
  await page.evaluate(() => {
    document.querySelector('iframe').contentWindow.__repaintMarker = 'alive';
  });

  await expect(page.getByText('Fade into the page colour')).toBeHidden();
  await page.getByLabel('Upload Background image').setInputFiles({ name: 'bars.png', mimeType: 'image/png', buffer: await harshImage() });
  await expect(page.getByLabel('Background image', { exact: true })).toHaveValue(/^\/api\/media\//, { timeout: 20_000 });
  await expect.poll(async () => (await layer(preview)).position, { timeout: 10_000 }).toBe('fixed');

  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && (response.request().postData() ?? '').includes('"veil":10'),
  );
  await page.getByRole('button', { name: 'Repeat', exact: true }).click();
  await page.getByLabel('Fade into the page colour', { exact: true }).fill('10');
  await expect(page.getByText(/You asked for 10% and your shop uses \d\d%/)).toBeVisible();
  await expect.poll(async () => (await layer(preview)).backgroundSize).toContain('320px');
  expect((await saved).ok()).toBeTruthy();
  expect(
    await page.evaluate(() => document.querySelector('iframe').contentWindow.__repaintMarker),
    'the preview must repaint, not reload',
  ).toBe('alive');

  // The same draft through the storefront route, in a page the customizer never touched.
  const direct = await page.context().newPage();
  await direct.goto(url);
  expect(await layer(direct)).toEqual(await layer(preview));

  // A draft is not the shop.
  await direct.goto(url.split('?')[0]);
  expect((await layer(direct)).content).toBe('none');
  await direct.close();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await openPanel();
  await expect(page.getByLabel('Fade into the page colour', { exact: true })).toHaveValue('10');

  await page.getByRole('button', { name: 'Clear Background image' }).click();
  await expect.poll(async () => (await layer(preview)).content, { timeout: 10_000 }).toBe('none');
});

const PALETTES = [
  { name: 'light', brand: { color: '#e58a1f', surface: '#fbfaf8', surfaceRaised: '#ffffff', text: '#22252b', textMuted: '#6b7280', scheme: 'light' }, buttons: { style: 'outline' } },
  { name: 'dark', brand: { color: '#2b5fd9', surface: '#0c1f33', surfaceRaised: '#15304c', text: '#eef4fb', textMuted: '#93a7bd', scheme: 'dark' }, buttons: { style: 'soft' } },
];

for (const { name, ...theme } of PALETTES) {
  test(`words on a ${name} page stay readable over the harshest image`, async ({ page }) => {
    test.setTimeout(90_000);
    const image = await uploadHarshImage(page);
    const pageBackground = { image, fit: 'tile', tileSize: 200, veil: 0 };

    for (const [path, selectors] of [
      ['', ['h1', '[class*="heroEyebrow"]', '[class*="heroLead"]', '[data-section-id="hero-1"] a', '[data-section-id="faq-1"] h2']],
      ['/products', ['main h2', 'main [class*="sectionSub"]']],
    ]) {
      const url = await draft(page, { preset: 'studio', ...theme, pageBackground }, path);
      for (const viewport of [DESKTOP, MOBILE]) {
        await page.setViewportSize(viewport);
        await page.goto(url);
        const at = `${path || 'home'} at ${viewport.width}px`;
        for (const selector of selectors) {
          const ratio = await paintedContrast(page, page.locator(selector).first());
          expect(ratio, `${selector}, ${at}`).toBeGreaterThanOrEqual(4.45);
          expect(ratio, `${selector}, ${at}: is the image there at all?`).toBeLessThan(20);
        }
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `overflow, ${at}`).toBeLessThanOrEqual(0);
      }
    }
  });
}

/** How far apart the lightest and darkest pixels are down the left edge of the window, 0 to 255. */
async function edgeSpread(page) {
  const shot = await page.screenshot({ clip: { x: 0, y: 300, width: 12, height: 400 } });
  const { channels } = await sharp(shot).greyscale().stats();
  return channels[0].max - channels[0].min;
}

test('fill the screen stays behind the content as the page scrolls', async ({ page }) => {
  // Bars across, so a strip down the edge crosses them.
  const image = await uploadHarshImage(page, 90);
  await page.goto(await draft(page, { preset: 'studio', pageBackground: { image, veil: 60 } }));
  await page.setViewportSize(DESKTOP);

  await expect.poll(() => edgeSpread(page), { message: 'behind the hero' }).toBeGreaterThan(20);
  await page.evaluate(() => window.scrollTo(0, 1100));
  await expect.poll(() => edgeSpread(page), { message: 'further down the page' }).toBeGreaterThan(20);
});

test('an image that fails to load leaves the page colour', async ({ page }) => {
  const url = await draft(page, {
    preset: 'studio',
    brand: { surface: '#e8f0ec' },
    pageBackground: { image: '/no-such-image.png', veil: 60 },
  });
  await page.setViewportSize(DESKTOP);
  await page.goto(url);
  const { data } = await sharp(await page.screenshot({ clip: { x: 0, y: 400, width: 1, height: 1 } }))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Within one step: the page colour laid over itself is still two blended layers.
  [0xe8, 0xf0, 0xec].forEach((channel, i) => expect(Math.abs(data[i] - channel)).toBeLessThanOrEqual(1));
});

test('an upload that no longer exists is refused when the draft is saved', async ({ page }) => {
  const response = await putDraft(page, {
    theme: { pageBackground: { image: '/api/media/00000000-0000-4000-8000-000000000000' } },
    sections: SECTIONS,
  });
  expect(response.status()).toBe(422);
});
