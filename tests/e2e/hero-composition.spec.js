const { test, expect } = require('@playwright/test');

const { ORIGIN, OTHER_MERCHANT, signIn } = require('../fixtures/sign-in');

/**
 * The hero's composition settings, from the customizer to the shopper.
 *
 * What only a browser can show: that a control repaints the preview, that the
 * preview and the storefront route agree, that the choice outlives a reload, and
 * that the text is legible in the pixels actually painted.
 *
 * Works on the second demo merchant's draft and puts it back. Nothing here
 * publishes, so specs reading the live demo shops can run alongside it.
 */

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/** The worst picture for light text and the worst for dark, in one image. */
const HARSH_IMAGE = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#fff"/>' +
    Array.from({ length: 16 }, (_, i) => `<rect x="${i * 100}" width="50" height="900"/>`).join('') +
    '</svg>',
).toString('base64')}`;

const HERO = {
  eyebrow: 'Eyebrow',
  heading: 'Extraordinary things outside',
  subheading: 'Supporting copy that runs on for long enough to need a second line on a phone.',
  primaryLabel: 'Shop',
  primaryHref: '/products',
  secondaryLabel: 'About',
  secondaryHref: '/products',
  image: HARSH_IMAGE,
  height: 'medium',
  align: 'left',
};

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

/** Replace the draft with a single hero and return the URL that renders it. */
async function draftHero(page, settings, theme = {}) {
  const response = await page.request.put('/api/admin/storefront-theme', {
    headers: { Origin: ORIGIN },
    data: {
      theme,
      sections: [{ id: 'hero-1', type: 'hero', enabled: true, settings: { ...HERO, ...settings } }],
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { storeSlug, previewToken } = await loadDraft(page);
  return `/store/${storeSlug}?preview=${previewToken}`;
}

/** Open the hero's settings by clicking it, once the preview is listening. */
async function selectHero(page, preview) {
  await expect(preview.locator('h1')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Loading your storefront…')).toBeHidden({ timeout: 60_000 });
  await preview.locator('h1').click();
}

test.beforeEach(async ({ page }) => {
  await signIn(page, OTHER_MERCHANT);
  original ??= await loadDraft(page);
});

test.afterAll(async ({ browser }) => {
  if (!original) return;
  const page = await browser.newPage();
  await signIn(page, OTHER_MERCHANT);
  await page.request.put('/api/admin/storefront-theme', {
    headers: { Origin: ORIGIN },
    data: { theme: original.theme, sections: original.sections },
  });
  await page.close();
});

test('a hero setting repaints the preview, persists, and matches the storefront', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(DESKTOP);
  const url = await draftHero(page, { layout: 'split' });
  await page.goto('/admin/design', { waitUntil: 'domcontentloaded' });

  const preview = page.frameLocator('iframe').locator('[data-section-type="hero"]');
  await selectHero(page, preview);

  const previewToken = () =>
    new URL(page.frames().find((frame) => frame.url().includes('?preview=')).url()).search;
  const openedWith = previewToken();

  // Controls that would do nothing here are not offered.
  await expect(page.getByLabel('Image framing')).toBeVisible();
  await expect(page.getByLabel('Dimming style')).toBeHidden();

  await page.getByLabel('Headline', { exact: true }).fill('Seen in the preview');
  await page.getByLabel('Layout', { exact: true }).selectOption('overlay');
  await page.getByLabel('Width', { exact: true }).selectOption('full');
  await page.getByLabel('Color', { exact: true }).selectOption('brand');
  await page.getByLabel('Headline size').selectOption('display');
  await page.getByLabel('Dimming style').selectOption('fade');

  await expect(preview.locator('h1')).toHaveText('Seen in the preview', { timeout: 20_000 });
  await expect(preview.locator('[class*="heroFade"]')).toHaveCount(1, { timeout: 20_000 });
  // Editing for longer than a token lives must not drop back to the published shop.
  expect(previewToken()).not.toBe(openedWith);

  // The same draft through the storefront route, in a page the customizer never touched.
  const direct = await page.context().newPage();
  await direct.setViewportSize(DESKTOP);
  await direct.goto(url);
  const markup = (locator) =>
    locator.evaluate((node) => {
      const copy = node.cloneNode(true);
      // React in the browser and React on the server write the same attributes in
      // a different order and with different spacing.
      for (const element of copy.querySelectorAll('*')) {
        if (element.hasAttribute('style')) element.setAttribute('style', element.style.cssText);
        const attributes = [...element.attributes].map(({ name, value }) => [name, value]).sort();
        for (const [name] of attributes) element.removeAttribute(name);
        for (const [name, value] of attributes) element.setAttribute(name, value);
      }
      return copy.innerHTML;
    });
  expect(await markup(direct.locator('[data-section-type="hero"]'))).toBe(await markup(preview));
  await direct.close();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await selectHero(page, preview);
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('full');
  await expect(page.getByLabel('Headline size')).toHaveValue('display');
  await expect(page.getByLabel('Dimming style')).toHaveValue('fade');
});

/**
 * Lowest contrast between a text element's ink and the pixels painted behind it.
 *
 * Read from a screenshot with the lettering hidden, because the scrim, the
 * gradient and the photograph only meet once the browser composites them.
 */
async function paintedContrast(page, selector) {
  // `>> nth=` picks one, so `.first()` only settles the plain selectors.
  const target = page.locator(`[data-section-type="hero"] ${selector}`).first();
  const { ink, clip } = await target.evaluate((node) => {
    // The lettering's own box: a button's border is drawn in the same ink.
    const range = document.createRange();
    range.selectNodeContents(node);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { ink: getComputedStyle(node).color, clip: { x, y: y + window.scrollY, width, height } };
  });
  await target.evaluate((node) => node.style.setProperty('-webkit-text-fill-color', 'transparent'));
  const shot = (await page.screenshot({ clip, fullPage: true })).toString('base64');
  await target.evaluate((node) => node.style.removeProperty('-webkit-text-fill-color'));

  return page.evaluate(
    async ([png, color]) => {
      const luminance = (r, g, b) => {
        const channel = (value) => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      // Not `fetch('data:…')`: the storefront's own CSP refuses it.
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const text = luminance(...color.match(/[\d.]+/g).slice(0, 3).map(Number));
      let worst = 21;
      for (let i = 0; i < data.length; i += 4) {
        const ground = luminance(data[i], data[i + 1], data[i + 2]);
        const [high, low] = text > ground ? [text, ground] : [ground, text];
        worst = Math.min(worst, (high + 0.05) / (low + 0.05));
      }
      return worst;
    },
    [shot, ink],
  );
}

const TREATMENTS = [
  { name: 'faded brand tint, edge to edge', layout: 'overlay', width: 'full', background: 'brand', overlayStyle: 'fade', headingSize: 'display' },
  { name: 'even brand tint', layout: 'overlay', background: 'brand', overlayOpacity: 0 },
  { name: 'faded shade, centred', layout: 'overlay', width: 'full', overlayStyle: 'fade', align: 'center' },
  { name: 'brand panel', layout: 'panel', width: 'full', background: 'brand', headingSize: 'large' },
  { name: 'brand ground beside a cutout', layout: 'split', width: 'full', background: 'brand', imageFrame: 'cutout', headingSize: 'display' },
];

/** One brand that takes light ink and one that takes dark: a wrong ground shows on only one of them. */
const BRANDS = ['#2a6fdb', '#e8a317'];

for (const { name, ...settings } of TREATMENTS) {
  test(`${name}: legible and contained on desktop and mobile`, async ({ page }) => {
    for (const color of BRANDS) {
      const url = await draftHero(page, settings, { brand: { color } });
      await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('[data-section-type="hero"] img')).toBeVisible();

      for (const viewport of [DESKTOP, MOBILE]) {
        await page.setViewportSize(viewport);
        const at = `${color} at ${viewport.width}px`;

        for (const selector of ['[class*="heroEyebrow"]', 'h1', '[class*="heroLead"]', 'a', 'a >> nth=1']) {
          const ratio = await paintedContrast(page, selector);
          // 0.1 for the 8-bit rounding of two blended layers.
          expect(ratio, `${selector}, ${at}`).toBeGreaterThanOrEqual(4.4);
        }

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `overflow, ${at}`).toBeLessThanOrEqual(0);
      }
    }
  });
}

test('a display headline is never cut mid-word', async ({ page }) => {
  const url = await draftHero(page, { layout: 'split', width: 'full', headingSize: 'display' }, { preset: 'voltage' });
  await page.goto(url);
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const broken = await page.evaluate(async () => {
      await document.fonts.ready;
      const text = document.querySelector('[data-section-type="hero"] h1').firstChild;
      const cut = [];
      let at = 0;
      for (const word of text.data.split(' ')) {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + word.length);
        if (new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1) cut.push(word);
        at += word.length + 1;
      }
      return cut;
    });
    expect(broken, `at ${width}px`).toEqual([]);
  }
});
