const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { signIn } = require('../fixtures/sign-in');

/**
 * What a storefront and its owner see when the subscription stops being paid.
 *
 * Runs on a store of its own: taking a demo store offline would fail whichever spec was using it.
 */
const db = new Pool({ connectionString: databaseUrl() });
const slug = `lapse-${randomUUID()}`;
const email = `${slug}@example.test`;
let ownerId;

/**
 * Replace the owner's subscriptions.
 *
 * @param {{status: string, lapsedDays?: number}[]} rows - One entry per subscription.
 */
async function setSubscriptions(rows) {
  await db.query('DELETE FROM subscriptions WHERE owner_id = $1', [ownerId]);
  for (const { status, lapsedDays = null } of rows) {
    await db.query(
      `INSERT INTO subscriptions (owner_id, stripe_customer_id, stripe_subscription_id, status, lapsed_at)
       VALUES ($1, 'cus_e2e', 'sub_' || gen_random_uuid(), $2, NOW() - make_interval(days => $3::int))`,
      [ownerId, status, lapsedDays]
    );
  }
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const user = await db.query(
    `INSERT INTO users (email, first_name, last_name, email_verified, is_active)
     VALUES ($1, 'Lapse', 'Fixture', TRUE, TRUE) RETURNING id`,
    [email]
  );
  ownerId = user.rows[0].id;
  const store = await db.query(
    `INSERT INTO stores (owner_id, store_name, store_slug, is_active, is_public)
     VALUES ($1, 'Lapse Fixture', $2, TRUE, TRUE) RETURNING id`,
    [ownerId, slug]
  );
  await db.query(
    `INSERT INTO blog_posts (store_id, title, slug, content, status, published_at)
     VALUES ($1, 'Hello', 'hello', 'Hello', 'published', NOW())`,
    [store.rows[0].id]
  );
});

test.afterAll(async () => {
  if (ownerId) {
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  }
  await db.end();
});

for (const { when, rows, open } of [
  { when: 'the owner has never subscribed', rows: [], open: true },
  { when: 'payment failed 13 days ago', rows: [{ status: 'past_due', lapsedDays: 13 }], open: true },
  { when: 'payment failed 15 days ago', rows: [{ status: 'past_due', lapsedDays: 15 }], open: false },
  {
    when: 'the owner came back after a long gap',
    rows: [{ status: 'canceled', lapsedDays: 90 }, { status: 'active' }],
    open: true,
  },
]) {
  test(`the storefront is ${open ? 'open' : 'closed'} when ${when}`, async ({ page }) => {
    await setSubscriptions(rows);

    const api = await page.request.get(`/api/stores/public?slug=${slug}`);
    expect(api.status()).toBe(open ? 200 : 404);

    // Checkout answers to the same rule, or a closed shop could still take money.
    const quote = await page.request.post('/api/checkout/quote', { data: { storeSlug: slug, items: [] } });
    expect(quote.status() === 404).toBe(!open);

    const post = await page.request.get(`/api/blog/by-slug/${slug}/hello`);
    expect(post.status()).toBe(open ? 200 : 404);

    await page.goto(`/store/${slug}`);
    await expect(page.getByRole('heading', { name: 'This shop is closed' })).toHaveCount(open ? 0 : 1);
  });
}

test('the owner of an offline store can still sign in and subscribe again', async ({ page }) => {
  await setSubscriptions([{ status: 'canceled', lapsedDays: 20 }]);
  await signIn(page, email);

  await page.goto('/admin');
  await expect(page.getByText('Your storefront is offline')).toBeVisible();
  await page.getByRole('link', { name: 'Go to billing' }).click();

  // The full price: the $1 offer went to the first subscription.
  await expect(page.getByRole('button', { name: 'Subscribe for $19.99' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Past invoices' })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
});
