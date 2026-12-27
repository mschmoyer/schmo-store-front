const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { ORIGIN, MERCHANT, signIn } = require('../fixtures/sign-in');

/**
 * Finding out how to connect an assistant, from the public docs and from the admin.
 *
 * Who may see any of it is pinned in `src/components/docs/__tests__/access.db.test.ts`.
 */

const PAGES = ['connect', 'tools', 'skills', 'security', 'troubleshooting'];
const ADDRESS = `${ORIGIN}/mcp`;

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

test.beforeAll(async () => {
  const db = new Pool({ connectionString: databaseUrl() });
  await db.query(
    `INSERT INTO platform_flags (key, enabled) VALUES ('mcp_everyone', TRUE)
     ON CONFLICT (key) DO UPDATE SET enabled = TRUE`
  );
  await db.end();
});

test('a visitor picks an app and copies its setup with the keyboard alone', async ({ page }) => {
  await page.goto('/docs');
  await expect(page).toHaveURL(/\/docs\/connect$/);

  await page.getByRole('tab', { name: 'Claude', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Claude Code' })).toBeFocused();

  // The panel holds one thing to press: the copy button.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText('Copied to your clipboard.');
  expect(await clipboard(page)).toBe(`claude mcp add --transport http --scope user rebelshops ${ADDRESS}`);

  // The choice is in the address, so a reload or a shared link opens on it.
  await expect(page).toHaveURL(/\?app=claude-code$/);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Claude Code' })).toHaveAttribute('aria-selected', 'true');
});

test('every page reads well on a phone, and has a Markdown version', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const slug of PAGES) {
    await page.goto(`/docs/${slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Docs pages' }).locator('[aria-current="page"]')).toHaveAttribute(
      'href',
      `/docs/${slug}`
    );
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${slug} scrolls sideways`).toBeLessThanOrEqual(0);

    const markdown = await request.get(`/docs/${slug}.md`);
    expect(markdown.headers()['content-type']).toContain('text/markdown');
    expect(await markdown.text()).toContain(`# ${await page.getByRole('heading', { level: 1 }).innerText()}`);
  }
  const list = await (await request.get('/llms.txt')).text();
  for (const slug of PAGES) expect(list).toContain(`${ORIGIN}/docs/${slug}.md`);
});

test('a merchant finds the setup in the admin without knowing the docs exist', async ({ page, context }) => {
  await signIn(page, MERCHANT);
  await page.goto('/admin/integrations');

  // First on the page, and the same picker as the docs.
  const section = page.getByRole('region', { name: 'Claude and ChatGPT' });
  await expect(page.locator('main h2').first()).toHaveText('Claude and ChatGPT');
  await expect(section.getByText(/No apps connected yet\.|\d+ apps? connected\./)).toBeVisible();
  await expect(section.getByRole('link', { name: 'Manage connected apps' })).toHaveAttribute('href', '/admin/security');

  await section.getByRole('tab', { name: 'ChatGPT' }).click();
  await section.getByRole('button', { name: /Copy address/ }).click();
  await expect(section.getByRole('status')).toHaveText('Copied to your clipboard.');
  expect(await clipboard(page)).toBe(ADDRESS);

  const [guide] = await Promise.all([context.waitForEvent('page'), section.getByRole('link', { name: 'Full guide' }).click()]);
  await expect(guide.getByRole('tab', { name: 'ChatGPT' })).toHaveAttribute('aria-selected', 'true');

  // In the left menu, just above View store.
  const menu = page.getByRole('navigation').filter({ hasText: 'View store' });
  const [docs] = await Promise.all([context.waitForEvent('page'), menu.getByRole('link', { name: /Documentation/ }).click()]);
  await expect(docs).toHaveURL(/\/docs\/connect$/);
  expect((await menu.innerText()).replace(/\s+/g, ' ')).toMatch(/Documentation Opens in a new tab View store/);
});

test('an admin who may not connect an assistant sees no mention of it', async ({ page }) => {
  // The switch is one row shared by every test, so the answer is changed here rather than the row.
  await page.route('**/api/admin/auth/verify', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    expect(body.data.user.mcpAddress).toBe(ADDRESS);
    body.data.user.mcpAddress = null;
    await route.fulfill({ response, json: body });
  });
  await signIn(page, MERCHANT);
  await page.goto('/admin/integrations');
  await expect(page.getByRole('heading', { name: /Shipping/ })).toBeVisible();
  await expect(page.getByText('View store')).toBeVisible();
  await expect(page.getByText('Documentation')).toHaveCount(0);
  await expect(page.locator('#assistants')).toHaveCount(0);
});
