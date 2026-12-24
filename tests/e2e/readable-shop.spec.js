const { test, expect } = require('@playwright/test');

const { paintedContrast } = require('../fixtures/painted-contrast');
const { ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * Every storefront route has one `h1` and words that can be read, on a light preset and on the
 * hardest palette: cream cards and cream text on a navy page.
 *
 * Works on the first demo merchant's draft and puts it back. The one page it adds is removed.
 */

const SHOP = '/store/demo-electronics';
const PAGE = `e2e-readable-${Date.now()}`;

const THEMES = {
  'a light preset': { preset: 'studio' },
  'cream cards on a navy page': {
    preset: 'studio',
    brand: { color: '#f4d35e', surface: '#0b2c63', surfaceRaised: '#f7f0e0', text: '#f7f0e0', textMuted: '#cfc8b8', scheme: 'dark' },
  },
};

/** Path, then the words that matter there. */
const ROUTES = [
  ['', ['h1', 'header nav a']],
  ['/products', ['a[aria-current="page"] span', '[data-surface="card"] h3']],
  ['/products?q=zzzz', ['h1', 'main h2 + p']],
  ['/product/anchor-charging-dock', ['nav[aria-label="Breadcrumb"] a', 'main a:has-text("View cart")']],
  ['/cart', ['aside a:has-text("Checkout")', 'main li a >> nth=1', 'footer a:has-text("Powered")']],
  ['/checkout', ['#review-heading', 'aside h2']],
  ['/account', ['h1', 'main p']],
  ['/order-success', ['main h1', 'main h1 + p']],
  [`/pages/${PAGE}`, ['h1']],
];

/** @type {{ theme: object, sections: object[] } | undefined} */
let original;

/** Read the signed-in merchant's draft. */
async function loadDraft(page) {
  const response = await page.request.get('/api/admin/storefront-theme');
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  return body.data ?? body;
}

const putDraft = (page, data) =>
  page.request.put('/api/admin/storefront-theme', { headers: { Origin: ORIGIN }, data });

/** Exactly one `h1`, and no level skipped on the way down. */
async function expectOutline(page, where) {
  await expect(page.locator('h1'), where).toHaveCount(1);
  const levels = await page
    .locator('h1, h2, h3, h4, h5, h6')
    .evaluateAll((all) => all.map((node) => Number(node.tagName[1])));
  expect(levels.filter((level, i) => i && level > levels[i - 1] + 1), `${where}: ${levels}`).toEqual([]);
}

test.describe.configure({ mode: 'default' });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: ORIGIN });
  await signIn(page);
  original = await loadDraft(page);
  const headers = { Origin: ORIGIN };
  const made = await page.request.post('/api/admin/pages', { headers, data: { title: 'About', slug: PAGE } });
  expect(made.ok(), await made.text()).toBeTruthy();
  expect((await page.request.post(`/api/admin/pages/${PAGE}/publish`, { headers })).ok()).toBeTruthy();
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: ORIGIN });
  await signIn(page);
  await page.request.delete(`/api/admin/pages/${PAGE}`, { headers: { Origin: ORIGIN } });
  if (original) await putDraft(page, { theme: original.theme, sections: original.sections });
  await page.close();
});

for (const [name, theme] of Object.entries(THEMES)) {
  test(`one h1 and readable words on every route: ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page);
    const saved = await putDraft(page, { theme, sections: original.sections });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const { previewToken } = await loadDraft(page);
    const open = (path) => page.goto(`${SHOP}${path}${path.includes('?') ? '&' : '?'}preview=${previewToken}`);

    await open('/product/anchor-charging-dock');
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.getByRole('link', { name: /^Cart, 1 item/ })).toBeVisible();

    for (const [path, selectors] of ROUTES) {
      await open(path);
      const where = path || 'home';
      await expectOutline(page, where);
      // Late arrivals (the cart, a quote) move the words after they are measured.
      await page.waitForLoadState('networkidle');
      for (const selector of selectors) {
        const ratio = await paintedContrast(page, page.locator(selector).first());
        expect(ratio, `${selector} on ${where}`).toBeGreaterThanOrEqual(4.45);
      }
    }
  });
}

test('the pages outside the shop theme have one h1 too', async ({ page }) => {
  for (const path of [`${SHOP}/product/no-such-product`, '/blog/demo-electronics', '/blog/demo-electronics/why-we-tune-aviator-flat', '/store']) {
    await page.goto(path);
    // These fetch in the browser; wait for the title that arrives with the content.
    await page.waitForLoadState('networkidle');
    await expectOutline(page, path);
  }
});
