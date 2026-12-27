/**
 * @jest-environment node
 */

/**
 * Checkout while a product's image is being deleted.
 *
 * A thumbnail that still exists is kept and one that does not is left out, but whatever happens to the
 * picture, a shopper who has paid gets their order. The locks are Postgres's, so this runs the real
 * checkout route and order writer against a real local database. Only Stripe is replaced.
 */

jest.unmock('@/lib/database/connection');
jest.mock('../../auth/public-limit', () => ({ limitByIp: jest.fn(async () => null) }));
jest.mock('../../services/afterResponse', () => ({ scheduleStoreDrain: jest.fn() }));
jest.mock('../../billing/payment-accounts', () => ({
  getPaymentAccountForStore: async () => ({
    stripeAccountId: 'acct_1', chargesEnabled: true, applicationFeeBps: 0
  }),
  computeApplicationFeeCents: () => 0
}));
jest.mock('../../stripe/client', () => ({
  getStripe: jest.fn(),
  getAppBaseUrl: () => 'https://shop.test',
  isStripeConfigured: () => true,
  StripeNotConfiguredError: class extends Error {}
}));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { Client } from 'pg';
import { POST } from '@/app/api/checkout/session/route';
import { getCheckoutSnapshot } from '@/lib/billing/checkout-sessions';
import { createPaidOrder } from '@/lib/billing/orders';
import { db } from '@/lib/database/connection';
import { getStripe } from '@/lib/stripe/client';
import { withLiveThumbnails } from '../references';
import { deleteMedia, mediaUrl, storeMedia } from '../store';
import { uniqueGif } from '@/lib/media/test-support/gif';

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);
const ownerId = randomUUID();
const storeId = randomUUID();
const EXTERNAL = 'https://images.example.test/mug.png';

/** Store a distinct 1x1 image and return its id. */
async function upload(): Promise<string> {
  const bytes = uniqueGif();
  const { media } = await storeMedia(storeId, new File([bytes], 'a.gif'), ownerId);
  return media.id as string;
}

/** Insert a product with ten in stock and return its id. */
async function product(image: string | null, price = 20): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, featured_image_url, stock_quantity,
                           track_inventory, requires_shipping, is_active)
     VALUES ($1, $2::text, 'Mug', $2::text, $3, $4, 10, TRUE, FALSE, TRUE) RETURNING id`,
    [storeId, randomUUID(), price, image]
  );
  return rows[0].id;
}

/** Take the image off its product, as a merchant does before deleting it. */
const unlink = (productId: string) =>
  db.query('UPDATE products SET featured_image_url = NULL WHERE id = $1 AND store_id = $2', [
    productId,
    storeId
  ]);

/**
 * Check out one of each product through the real route.
 *
 * @param productIds - What is in the cart.
 * @param whilePaying - Runs after the cart is priced and before the snapshot is recorded.
 * @returns The Checkout Session id.
 */
async function checkout(productIds: string[], whilePaying = async () => {}): Promise<string> {
  const id = `cs_${randomUUID()}`;
  (getStripe as unknown as ReturnType<typeof jest.fn>).mockReturnValue({
    checkout: {
      sessions: {
        create: async () => {
          await whilePaying();
          return { id, url: 'https://stripe.test', expires_at: Math.floor(Date.now() / 1000) + 3600 };
        }
      }
    }
  });
  const response = await POST(
    new NextRequest('https://shop.test/api/checkout/session', {
      method: 'POST',
      body: JSON.stringify({
        storeId,
        items: productIds.map((product_id) => ({ product_id, quantity: 1 })),
        customer: { firstName: 'A', lastName: 'B', email: 'a@example.test' },
        shippingAddress: { addressLine1: '1 St', city: 'Austin', state: 'TX', postalCode: '78701' }
      })
    })
  );
  const body = await response.json();
  expect({ status: response.status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body.data.sessionId;
}

/** The thumbnails recorded for a Checkout Session, in cart order. */
const snapshotImages = async (sessionId: string) =>
  (await getCheckoutSnapshot(sessionId))!.items.map((item) => item.imageUrl);

/** Write the paid order for a session, as the Stripe webhook does. */
async function pay(sessionId: string) {
  const snapshot = (await getCheckoutSnapshot(sessionId))!;
  return createPaidOrder({
    storeId,
    items: snapshot.items,
    totals: snapshot.totals,
    currency: snapshot.currency,
    customer: snapshot.customer,
    shippingAddress: snapshot.shippingAddress,
    shippingMethod: snapshot.shippingMethod,
    couponId: null,
    stripeCheckoutSessionId: sessionId,
    stripePaymentIntentId: `pi_${sessionId}`,
    stripeAccountId: 'acct_1',
    amountCapturedCents: snapshot.totals.totalCents,
    applicationFeeCents: null
  });
}

/** Check an order is whole: paid, every line there, stock moved, session closed. Returns its images. */
async function expectWholeOrder(sessionId: string, productIds: string[]): Promise<(string | null)[]> {
  const { rows: orders } = await db.query<{ id: string; payment_status: string }>(
    'SELECT id, payment_status FROM orders WHERE stripe_checkout_session_id = $1',
    [sessionId]
  );
  expect(orders).toEqual([{ id: expect.any(String), payment_status: 'paid' }]);
  const { rows: lines } = await db.query<{ image: string | null; stock: number; quantity: number }>(
    `SELECT i.product_image_url AS image, i.quantity, p.stock_quantity AS stock
       FROM order_items i JOIN products p ON p.id = i.product_id
      WHERE i.order_id = $1 ORDER BY array_position($2::uuid[], i.product_id)`,
    [orders[0].id, productIds]
  );
  expect(lines.map(({ quantity, stock }) => ({ quantity, stock }))).toEqual(
    productIds.map(() => ({ quantity: 1, stock: 9 }))
  );
  const { rows: sessions } = await db.query(
    'SELECT status, order_id FROM checkout_sessions WHERE stripe_checkout_session_id = $1',
    [sessionId]
  );
  expect(sessions).toEqual([{ status: 'completed', order_id: orders[0].id }]);
  return lines.map((line) => line.image);
}

/** Make the thumbnail check fail inside Postgres, which aborts the statement for real. */
function breakThumbnailCheck() {
  const transaction = db.transaction.bind(db);
  return jest.spyOn(db, 'transaction').mockImplementation(((run: (tx: unknown) => Promise<unknown>) =>
    transaction((client) =>
      run({
        query: (text: string, values?: unknown[]) =>
          client.query(text.replace('hold_media(', 'no_such_function('), values)
      })
    )) as never);
}

(isLocal ? describe : describe.skip)('checkout and image deletion', () => {
  let other: Client;
  let blocker: number;

  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'A', 'B')`, [
      ownerId,
      `checkout-${ownerId}@example.test`
    ]);
    /* Flagged demo only to stay out of the platform totals other suites add up. */
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_demo, is_active, is_public)
       VALUES ($1::uuid, $2, 'Checkout', 'checkout-' || $1::text, TRUE, TRUE, TRUE)`,
      [storeId, ownerId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await db.close();
  });

  beforeEach(async () => {
    other = new Client({ connectionString: url });
    await other.connect();
    blocker = (await other.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await other.end();
  });

  /** Wait until something is held up by `other` itself, not by a lock another suite holds. */
  async function untilBlocked(): Promise<void> {
    for (let tries = 0; tries < 150; tries++) {
      const { rows } = await db.query(
        'SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY (pg_blocking_pids(pid))',
        [blocker]
      );
      if (rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Nothing waited for the delete');
  }

  /** Begin deleting an image on `other` and leave it uncommitted. */
  async function beginDelete(id: string): Promise<void> {
    await other.query('BEGIN');
    await other.query('DELETE FROM product_media WHERE id = $1', [id]);
  }

  it('keeps stored and external thumbnails', async () => {
    const image = mediaUrl(await upload());
    const cart = [await product(image), await product(EXTERNAL), await product(null)];
    const session = await checkout(cart);
    await pay(session);
    expect(await expectWholeOrder(session, cart)).toEqual([image, EXTERNAL, null]);
  });

  it('leaves out an image deleted after the cart was priced', async () => {
    const id = await upload();
    const cart = [await product(mediaUrl(id)), await product(EXTERNAL)];
    const session = await checkout(cart, async () => {
      await unlink(cart[0]);
      expect(await deleteMedia(storeId, id)).toBe(true);
    });
    expect(await snapshotImages(session)).toEqual([null, EXTERNAL]);
    await pay(session);
    expect(await expectWholeOrder(session, cart)).toEqual([null, EXTERNAL]);
  });

  it.each([
    ['COMMIT', 'leaves the image out when the delete goes through'],
    ['ROLLBACK', 'keeps the image when the delete does not']
  ])('waits for a delete in progress (%s) and %s', async (ending) => {
    const id = await upload();
    const cart = [await product(mediaUrl(id))];
    let finished = Promise.resolve();
    const session = await checkout(cart, async () => {
      await beginDelete(id);
      finished = untilBlocked().then(async () => void (await other.query(ending)));
    });
    await finished;
    expect(await snapshotImages(session)).toEqual([ending === 'COMMIT' ? null : mediaUrl(id)]);
  });

  it('keeps the image from being deleted once checkout has claimed it', async () => {
    const id = await upload();
    const cart = [await product(mediaUrl(id))];
    let deleting: Promise<unknown> = Promise.resolve();
    const transaction = db.transaction.bind(db);
    const session = await checkout(cart, async () => {
      await unlink(cart[0]);
      /* Hold the snapshot open after its last statement, and start the delete before it commits. */
      jest.spyOn(db, 'transaction').mockImplementationOnce(((run: (tx: unknown) => Promise<unknown>) =>
        transaction(async (client) => {
          const result = await run(client);
          const pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          deleting = deleteMedia(storeId, id).catch((error) => error);
          blocker = pid;
          await untilBlocked();
          return result;
        })) as never);
    });
    expect(await deleting).toMatchObject({ status: 409 });
    await pay(session);
    expect(await expectWholeOrder(session, cart)).toEqual([mediaUrl(id)]);
  });

  it('leaves out a thumbnail that an older snapshot recorded and has since gone', async () => {
    const cart = [await product(mediaUrl(randomUUID())), await product(EXTERNAL)];
    const session = await checkout(cart);
    await db.query(
      `UPDATE checkout_sessions SET line_items = jsonb_set(line_items, '{0,imageUrl}', to_jsonb($2::text))
        WHERE stripe_checkout_session_id = $1`,
      [session, mediaUrl(randomUUID())]
    );
    await pay(session);
    expect(await expectWholeOrder(session, cart)).toEqual([null, EXTERNAL]);
  });

  it('writes the paid order when an image stays locked, without the one it could not check', async () => {
    const [stuck, free] = [await upload(), await upload()];
    const cart = [await product(mediaUrl(stuck)), await product(mediaUrl(free)), await product(EXTERNAL)];
    const session = await checkout(cart);
    await beginDelete(stuck);

    const started = Date.now();
    const order = await pay(session);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(Date.now() - started).toBeLessThan(6000);

    /* The delete is still open: the order did not wait for it to end. */
    await other.query('ROLLBACK');
    expect(order.alreadyExisted).toBe(false);
    expect(await expectWholeOrder(session, cart)).toEqual([null, mediaUrl(free), EXTERNAL]);
  }, 15000);

  it('opens checkout when an image stays locked', async () => {
    const id = await upload();
    const session = await checkout([await product(mediaUrl(id))], () => beginDelete(id));
    await other.query('ROLLBACK');
    expect(await snapshotImages(session)).toEqual([null]);
  }, 15000);

  it('writes the paid order when the check itself fails, and only once', async () => {
    const cart = [await product(mediaUrl(await upload())), await product(EXTERNAL)];
    const session = await checkout(cart);
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    breakThumbnailCheck();

    const order = await pay(session);
    expect(logged).toHaveBeenCalledWith('Order thumbnails left out:', expect.stringContaining('no_such_function'));
    expect(await expectWholeOrder(session, cart)).toEqual([null, EXTERNAL]);
    expect(await pay(session)).toEqual({ ...order, alreadyExisted: true });
    await expectWholeOrder(session, cart);
  });

  it('opens checkout when the check itself fails', async () => {
    const cart = [await product(mediaUrl(await upload())), await product(EXTERNAL)];
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    breakThumbnailCheck();
    expect(await snapshotImages(await checkout(cart))).toEqual([null, EXTERNAL]);
  });

  it('places a free order without a deleted image', async () => {
    const cart = [await product(mediaUrl(randomUUID()), 0), await product(EXTERNAL, 0)];
    expect(await expectWholeOrder(await checkout(cart), cart)).toEqual([null, EXTERNAL]);
  });

  it('does not leave its short lock timeout on the rest of the order', async () => {
    const items = [{ imageUrl: mediaUrl(await upload()) }];
    await db.transaction(async (tx) => {
      const setting = async () => (await tx.query('SHOW lock_timeout')).rows[0].lock_timeout;
      const before = await setting();
      expect(await withLiveThumbnails(tx, items)).toEqual(items);
      expect(await setting()).toBe(before);
    });
  });
});
