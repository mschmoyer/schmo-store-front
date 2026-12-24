const { test, expect } = require('@playwright/test');
const sharp = require('sharp');

const { paintedContrast } = require('../fixtures/painted-contrast');
const { MERCHANT, ORIGIN, signIn } = require('../fixtures/sign-in');

/**
 * Card styles, decoration, tilt and margin pictures, on every kind of card.
 *
 * Decoration is the sort of thing that quietly lands on a button. So each style is drafted once, and
 * then every decoration and tilt is tried at every width by changing the attributes `cards.ts`
 * writes. Works on the demo merchant's draft and puts it back; nothing here publishes.
 */

const STYLES = ['flat', 'outline', 'raised', 'paper', 'ticket'];
const DECORATIONS = [null, 'tape', 'pin', 'corners'];
const TILTS = [null, 'slight'];
const WIDTHS = [320, 390, 768, 1280];

/** Light cards on a dark page: the pairing where a wrong ink disappears. */
const THEME = {
  preset: 'studio',
  brand: { color: '#d8892b', surface: '#16243c', surfaceRaised: '#f4ead4', text: '#f3eee2', textMuted: '#b4bfd2', scheme: 'dark' },
  typography: { labelFont: 'ibm-plex-mono', accentFont: 'caveat' },
  productCard: {
    showSku: true, showSummary: true, summaryStyle: 'accent', showTag: true, showVendor: true, showQuickAdd: true,
    nameSize: 'large', badgeStyle: 'stamp', hoverEffect: 'lift',
  },
};

/** @param {string} sticker - URL of the picture for the FAQ's margin. */
const sections = (sticker) => {
  const section = (type, settings) => ({ id: `${type}-1`, type, enabled: true, settings });
  return [
    section('featured-collection', { limit: 4 }),
    section('collection-grid', { limit: 3, showCount: true }),
    section('image-with-text', { boxed: true, heading: 'On a card', body: 'Words.', tagline: 'A line', badge: 'New', image: '/demo/products/orbit-webcam-clip.svg', ctaLabel: 'Read', secondaryLabel: 'More', secondaryHref: '/products' }),
    section('value-props', { style: 'cards', items: [{ icon: 'IconLeaf', title: 'One', body: 'Words about it.' }, { icon: 'IconTag', title: 'Two', body: 'Words about it.' }] }),
    section('testimonials', { items: [{ quote: 'Good.', author: 'Sam', rating: 5 }, { quote: 'Better.', author: 'Kim', rating: 4 }] }),
    section('blog-posts', { limit: 2 }),
    section('faq', { sticker, stickerSize: 'large', items: [{ question: 'Why?', answer: 'Because.' }, { question: 'When?', answer: 'Soon.' }] }),
  ];
};

// In order, because they share a draft; not `serial`, so one failure does not hide the rest.
test.describe.configure({ mode: 'default' });
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** @type {{ theme: object, sections: object[] }} */
let original;
let sticker = '';

async function loadDraft(page) {
  const response = await page.request.get('/api/admin/storefront-theme');
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  return body.data ?? body;
}

/** Save a draft and return its response. */
const putDraft = (page, data) =>
  page.request.put('/api/admin/storefront-theme', { headers: { Origin: ORIGIN }, data });

/** Draft one set of shop-wide cards and open the preview, tall enough to hold the whole page. */
async function open(page, cards, productCard = {}) {
  const theme = { ...THEME, cards, productCard: { ...THEME.productCard, ...productCard } };
  const saved = await putDraft(page, { theme, sections: sections(sticker) });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const { storeSlug, previewToken } = await loadDraft(page);
  await page.setViewportSize({ width: 1280, height: 9000 });
  await page.goto(`/store/${storeSlug}?preview=${previewToken}`);
}

/**
 * Every link and button on a card whose centre is not its own, and how far the page scrolls sideways.
 * @returns {Promise<{ covered: string[], checked: number, overflow: number }>}
 */
const measure = (page) =>
  page.evaluate(() => {
    const covered = [];
    const controls = document.querySelectorAll(
      '[data-card] :is(a, button, summary), a[data-card], [data-sections-root] section a',
    );
    for (const control of controls) {
      // Quick add has a copy for touch screens, not drawn here. See the touch test below.
      if (control.getClientRects().length === 0) continue;
      const { x, y, width, height } = control.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      if (!hit || !control.contains(hit)) covered.push(control.textContent.trim().slice(0, 40));
    }
    const { scrollWidth, clientWidth } = document.documentElement;
    return { covered, checked: controls.length, overflow: scrollWidth - clientWidth };
  });

/** Dress every card on the page differently, as `cardLook` would. */
const redress = (page, decoration, tilt) =>
  page.locator('[data-card]').evaluateAll(
    (cards, look) => {
      for (const card of cards)
        for (const [name, value] of Object.entries(look))
          if (value) card.setAttribute(name, value);
          else card.removeAttribute(name);
    },
    { 'data-decoration': decoration, 'data-tilt': tilt },
  );

test.beforeEach(async ({ page }) => {
  await signIn(page, MERCHANT);
  original ??= await loadDraft(page);
  if (sticker) return;
  const buffer = await sharp({ create: { width: 300, height: 400, channels: 4, background: '#3f8f5b' } }).png().toBuffer();
  const upload = await page.request.post('/api/admin/media', {
    headers: { Origin: ORIGIN },
    multipart: { files: { name: 'leaf.png', mimeType: 'image/png', buffer } },
  });
  sticker = (await upload.text()).match(/\/api\/media\/[0-9a-f-]{36}/)[0];
});

test.afterAll(async ({ browser }) => {
  if (!original) return;
  const page = await browser.newPage();
  await signIn(page, MERCHANT);
  await putDraft(page, { theme: original.theme, sections: original.sections });
  await page.close();
});

/** The words on each kind of card, muted ones first: those have the least contrast to lose. */
const WORDS = [
  '[class*="sku"]', '[class*="vendor"]', 'article [class*="accentLine"]', 'article [class*="stock"]',
  '[class*="tileCount"]', '[class*="propBody"]', '[class*="quoteAuthor"]', '[class*="postExcerpt"]', '[class*="faqAnswer"]',
  '[class*="splitCopy"] [class*="prose"] p',
];

/** Ink that is not lettering, and a clamped line nobody sees, would be measured as the ground. */
const LETTERING_ONLY = `
  * { transition: none !important; }
  article [class*="stockDot"] { visibility: hidden; }
  article [class*="accentLine"] { -webkit-line-clamp: none !important; }
  article [data-look="stamp"] { border-color: transparent !important; box-shadow: none !important; }
`;

for (const style of STYLES) {
  test(`${style} cards stay clickable and readable under every decoration`, async ({ page }) => {
    await open(page, { style, surface: 'card', decoration: 'tape', tilt: 'slight' });
    await expect(page.locator(`[data-card="${style}"][data-decoration="tape"][data-tilt="slight"]`).nth(12)).toBeVisible();
    const main = page.locator('main');
    const spoken = await main.ariaSnapshot();

    // Fonts arriving late move the words out from under the measurement.
    await page.waitForLoadState('networkidle');
    const lettering = await page.addStyleTag({ content: LETTERING_ONLY });
    for (const selector of [...WORDS, 'article [data-look="stamp"]']) {
      const ratio = await paintedContrast(page, page.locator(selector).first());
      expect(ratio, selector).toBeGreaterThanOrEqual(4.5);
    }
    await lettering.evaluate((node) => node.remove());

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 9000 });
      for (const decoration of DECORATIONS) {
        for (const tilt of TILTS) {
          await redress(page, decoration, tilt);
          const { covered, checked, overflow } = await measure(page);
          const at = `${decoration ?? 'plain'}, ${tilt ?? 'straight'}, ${width}px`;
          expect(checked, at).toBeGreaterThan(15);
          expect(covered, `covered: ${at}`).toEqual([]);
          expect(overflow, `overflow: ${at}`).toBeLessThanOrEqual(0);
        }
      }
    }

    await redress(page, null, null);
    expect(await main.ariaSnapshot(), 'decoration must not be announced').toBe(spoken);
  });
}

test('a margin picture keeps clear of the content, and leaves when there is no room', async ({ page }) => {
  await open(page, { style: 'paper' });
  const band = page.locator('[data-section-id="faq-1"]');
  const picture = band.locator('img[aria-hidden]');
  await picture.scrollIntoViewIfNeeded();
  await expect(picture).toBeVisible();

  const [art, words, heading] = await Promise.all(
    [picture, band.locator('[data-card]'), band.locator('h2')].map((locator) => locator.boundingBox()),
  );
  expect(art.width).toBeGreaterThan(70);
  expect(art.x).toBeGreaterThan(Math.max(words.x + words.width, heading.x + heading.width));

  for (const width of [390, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await picture.boundingBox())?.width ?? 0, `at ${width}px`).toBe(0);
  }
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });

  // Every style, and between them every picture shape.
  for (const [style, imageRatio] of [
    ['flat', 'square'], ['outline', 'landscape'], ['raised', 'wide'], ['paper', 'portrait'], ['ticket', 'square'],
  ]) {
    test(`quick add can be tapped on ${style} cards`, async ({ page }) => {
      await open(page, { style, surface: 'card' }, { imageRatio });
      for (const width of [320, 390, 820]) {
        await page.setViewportSize({ width, height: 9000 });
        const problems = await page.locator('article').evaluateAll((cards) =>
          cards.flatMap((card) => {
            const name = card.querySelector('h3').textContent;
            const buttons = [...card.querySelectorAll('button')].filter((node) => node.getClientRects().length > 0);
            if (card.textContent.includes('Sold out')) return buttons.length === 0 ? [] : [`${name}: sold out, yet for sale`];
            if (buttons.length !== 1) return [`${name}: ${buttons.length} buttons`];
            const box = buttons[0].getBoundingClientRect();
            const edge = card.getBoundingClientRect();
            const photo = card.querySelector('[data-frame]').getBoundingClientRect();
            const found = [];
            // Its corners as well as its middle: half a button is still clipped.
            for (const x of [box.left + 6, box.left + box.width / 2, box.right - 6])
              for (const y of [box.top + 6, box.bottom - 6])
                if (!buttons[0].contains(document.elementFromPoint(x, y))) found.push(`${name}: covered at ${x | 0},${y | 0}`);
            if (box.height < 44) found.push(`${name}: ${box.height}px tall`);
            if (box.bottom > edge.bottom || box.right > edge.right) found.push(`${name}: outside its card`);
            if (box.top < photo.bottom) found.push(`${name}: over the photograph`);
            return found;
          }),
        );
        expect(problems, `${width}px`).toEqual([]);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
      }

      const card = page.locator('article').filter({ has: page.getByRole('button', { name: /quick add/i }) }).first();
      const tag = card.locator('[class*="tag"]').first();
      const url = page.url();
      await card.getByRole('button', { name: /quick add/i }).tap();
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('cart') ?? '[]').length)).toBe(1);
      expect(page.url(), 'a tap on the button must not open the product').toBe(url);
      if (await tag.count()) await expect(tag).toBeVisible();
    });
  }
});
