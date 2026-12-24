const { test, expect } = require('@playwright/test');
const sharp = require('sharp');

const { paintedContrast } = require('../fixtures/painted-contrast');
const { ORIGIN, OTHER_MERCHANT, signIn } = require('../fixtures/sign-in');

/**
 * The site builder's controls, used the way a merchant would: set up a paper surface, put a section
 * on it, dress the cards, and use one upload twice. Each is checked in the preview.
 *
 * Works on the third demo merchant's draft and puts it back. Nothing here publishes.
 */

const THIRD_MERCHANT = 'another.user@example.com';
const PAPER = '#f6efdf';
const PAPER_RGB = 'rgb(246, 239, 223)';

const SECTIONS = [
  { id: 'faq-1', type: 'faq', enabled: true, settings: { heading: 'Good questions', items: [{ question: 'First?', answer: 'Yes.' }, { question: 'Second?', answer: 'No.' }] } },
  { id: 'reasons-1', type: 'value-props', enabled: true, settings: { style: 'cards', items: [{ icon: 'IconTruck', title: 'Made here', body: 'By us.' }] } },
  { id: 'story-1', type: 'image-with-text', enabled: true, settings: { heading: 'Our story', image: '' } },
];
const THEME = {
  preset: 'studio',
  brand: { color: '#e8842a', surface: '#0c1f33', surfaceRaised: '#15304c', text: '#eef4fb', textMuted: '#93a7bd', scheme: 'dark' },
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

/** Save a draft. */
async function putDraft(page, data) {
  const response = await page.request.put('/api/admin/storefront-theme', { headers: { Origin: ORIGIN }, data });
  expect(response.ok(), await response.text()).toBeTruthy();
}

/** A picture nobody else has uploaded, so its name and count can be relied on. */
const picture = (color) =>
  sharp({ create: { width: 640, height: 480, channels: 3, background: color } }).png().toBuffer();

/** Open the customizer on the test draft and wait for its preview. */
async function openCustomizer(page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await putDraft(page, { theme: THEME, sections: SECTIONS });
  await page.goto('/admin/design', { waitUntil: 'domcontentloaded' });
  const preview = page.frameLocator('iframe');
  await expect(preview.getByRole('heading', { name: 'Good questions' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Loading your storefront…')).toBeHidden({ timeout: 60_000 });
  return preview;
}

/** Leave whichever panel is open. */
async function backToRoot(page) {
  const back = page.locator('aside').getByRole('button', { name: /^(Sections|Theme)$/ });
  if (await back.isVisible()) await back.click();
}

/** Open one section's settings. */
async function openSection(page, name) {
  await backToRoot(page);
  await page.getByRole('tab', { name: 'Sections' }).click();
  await page.locator('[data-section-row]').getByRole('button', { name, exact: true }).click();
}

/** Open one theme panel. */
async function openTheme(page, name) {
  await backToRoot(page);
  await page.getByRole('tab', { name: 'Theme' }).click();
  await page.getByRole('button', { name }).click();
}

const background = (locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor);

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

test('a surface is set up from the section that wanted it, and its text stays readable', async ({ page }) => {
  test.setTimeout(120_000);
  const preview = await openCustomizer(page);

  await openSection(page, 'FAQ');
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  await page.getByLabel('Section color').selectOption('one');
  await expect(page.getByText(/Surface one has no colour yet/)).toBeVisible();

  await page.getByRole('button', { name: 'Set up Surface one' }).click();
  await page.getByRole('button', { name: /Set up Surface one/ }).click();
  const paper = page.getByRole('region', { name: 'Surface one' });
  await expect(paper.getByRole('img', { name: 'Sample of Surface one' })).toBeVisible();
  await paper.getByLabel('Background hex value').fill(PAPER);

  // Pale ink on paper: accepted, adjusted, and said so.
  await paper.getByLabel('Text hex value').fill('#d8d0c0');
  await expect(paper.getByText('Adjusted for readability')).toBeVisible();

  const band = preview.locator('[data-section-id="faq-1"] [data-surface="one"], [data-section-id="faq-1"][data-surface="one"]').first();
  await expect.poll(() => background(band), { timeout: 20_000 }).toBe(PAPER_RGB);

  // Back leads to the section that asked, with its group still open.
  await page.getByRole('button', { name: 'FAQ', exact: true }).click();
  await expect(page.getByLabel('Section color')).toHaveValue('one');
  await expect(page.getByText(/Surface one has no colour yet/)).toBeHidden();

  await expect
    .poll(async () => (await loadDraft(page)).theme.surfaces?.one, { timeout: 15_000 })
    .toEqual({ background: PAPER, text: '#d8d0c0' });
  const { storeSlug, previewToken } = await loadDraft(page);
  const shop = await page.context().newPage();
  await shop.goto(`/store/${storeSlug}?preview=${previewToken}`);
  expect(await paintedContrast(shop, shop.getByRole('heading', { name: 'Good questions' }))).toBeGreaterThanOrEqual(4.45);
  await shop.close();
});

test('cards are dressed for the whole shop, and one section can be reset', async ({ page }) => {
  test.setTimeout(120_000);
  const preview = await openCustomizer(page);
  const card = preview.locator('[data-section-id="reasons-1"] [data-surface]', { hasText: 'Made here' }).last();

  await openTheme(page, /^Cards/);
  await page.getByRole('radio', { name: 'Raised' }).check();
  await page.getByRole('radio', { name: 'Tape' }).check();
  await expect(card).toHaveAttribute('data-card', 'raised', { timeout: 20_000 });
  await expect(card).toHaveAttribute('data-decoration', 'tape');

  await openSection(page, 'Value props');
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await page.getByLabel('Card style').selectOption('outline');
  await expect(card).toHaveAttribute('data-card', 'outline', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Reset Cards' }).click();
  await expect(card).toHaveAttribute('data-card', 'raised', { timeout: 20_000 });
});

test('a list item takes a long answer and reorders', async ({ page }) => {
  test.setTimeout(120_000);
  const preview = await openCustomizer(page);
  await openSection(page, 'FAQ');

  await page.getByRole('button', { name: 'Add question' }).click();
  await expect(page.getByLabel('Question', { exact: true })).toBeFocused();
  const question = 'Does every single character of a rather long question survive being typed? '.repeat(3).slice(0, 200).trim();
  await page.keyboard.type(question);
  await expect(page.getByLabel('Question', { exact: true })).toHaveValue(question);
  await page.getByLabel('Answer', { exact: true }).fill('It does.');
  await page.getByRole('button', { name: 'Move question 3 up' }).click();
  await expect(page.getByRole('button', { name: 'Move question 2 up' })).toBeFocused();

  const questions = preview.locator('[data-section-id="faq-1"] summary');
  await expect(questions.nth(1)).toContainText(question, { timeout: 20_000 });
});

test('one upload is used twice, and never offered to another shop', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const preview = await openCustomizer(page);
  const name = `builder-controls-${Date.now()}.png`;
  const [r, g, b] = Array.from({ length: 3 }, () => Math.floor(Math.random() * 256));

  let uploads = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/admin/media')) uploads += 1;
  });

  await openSection(page, 'Image with text');
  await page.getByLabel('Upload Image', { exact: true }).setInputFiles({ name, mimeType: 'image/png', buffer: await picture({ r, g, b }) });
  const address = page.getByLabel('Image', { exact: true });
  await expect(address).toHaveValue(/^\/api\/media\//, { timeout: 20_000 });
  const url = await address.inputValue();

  await openTheme(page, /^Background image/);
  await page.getByRole('button', { name: 'Choose from your images' }).click();
  const library = page.getByRole('dialog', { name: /Choose from your images/ });
  await library.getByRole('button', { name: new RegExp(name) }).click();
  await expect(library).toBeHidden();
  await expect(page.getByLabel('Background image', { exact: true })).toHaveValue(url);
  expect(uploads).toBe(1);

  await expect(preview.locator(`[data-section-id="story-1"] img[src*="${url.split('/').pop()}"]`)).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => preview.locator('.storefront').evaluate((node) => getComputedStyle(node, '::before').backgroundImage))
    .toContain(encodeURIComponent(url));

  // Another shop asking for this one's library gets its own.
  const { storeId } = await loadDraft(page);
  const other = await browser.newPage();
  await signIn(other, OTHER_MERCHANT);
  const theirs = await other.request.get(`/api/admin/media?limit=100&store_id=${storeId}`);
  expect(theirs.ok()).toBeTruthy();
  expect(await theirs.text()).not.toContain(url);
  await other.close();
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(`${ORIGIN}/api/admin/media`)).status()).toBe(401);
  await anonymous.close();
});
