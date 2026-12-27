/**
 * @jest-environment node
 */

/** Adding and cancelling an order by hand, against a real Postgres and a fake ShipStation. */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'node:crypto';
import type { ClientCartItem } from '@/lib/billing/types';
import { readProductVariants, saveProductVariants } from '@/lib/catalog/variants.db';
import { saveVariantsSchema } from '@/lib/catalog/variant-schema';
import { db, getPool } from '@/lib/database/connection';
import { enqueueOrderEmail, processOrderEmailJob } from '@/lib/email/order-emails';
import { saveCredentials } from '@/lib/shipstation/credentials';
import { enqueueOrderPush, processOrderPushJob } from '@/lib/shipstation/orderPush';
import { fakeShipStation } from '@/lib/shipstation/test-support/fakeShipStation';
import { repriceCart } from '../../cart';
import { createPaidOrder } from '../../orders';
import {
  ManualOrderError,
  cancelManualOrder,
  createManualOrder,
  deleteLapsedQuotes,
  findSellableItems,
  previewManualOrder,
  type ManualOrderAuthor,
} from '..';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const [ownerId, strangerId, storeId, otherStoreId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const admin: ManualOrderAuthor = { storeId, userId: ownerId, connection: null };

const ADDRESS = { line1: '1 Way', city: 'Austin', state: 'TX', postal_code: '78701' };
const SAM = { first_name: 'Sam', last_name: 'Ortiz' };

/** What a merchant enters, picked up and paid in cash unless a test says otherwise. */
const entered = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items, customer: SAM, pickup: true, payment_method: 'cash', ...over,
});

/** A product with stock in both ledgers. */
async function product(stock: number, over: { store?: string; price?: string; ships?: boolean; backorder?: boolean } = {}) {
  const store = over.store ?? storeId;
  const sku = `M-${randomUUID().slice(0, 8)}`;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, allow_backorder, requires_shipping, is_active, weight, weight_unit)
     VALUES ($1, $2::text, 'Mug ' || $2::text, $2::text, $3, $4, TRUE, $5, $6, TRUE, 6, 'oz') RETURNING id`,
    [store, sku, over.price ?? '12.50', stock, over.backorder ?? false, over.ships ?? true]
  );
  await db.query('INSERT INTO inventory (store_id, sku, available, on_hand, allocated) VALUES ($1, $2, $3, $3, 0)', [
    store, sku, stock,
  ]);
  return { id: rows[0].id, sku };
}

/** A tee in two sizes, three of each. */
async function tee() {
  const { id, sku } = await product(0);
  const before = (await readProductVariants(storeId, id))!;
  const saved = await saveProductVariants(
    storeId,
    id,
    saveVariantsSchema.parse({
      version: before.version,
      options: [{ name: 'Size', values: ['Large', 'Small'].map((value) => ({ value, swatch: null })) }],
      variants: ['Large', 'Small'].map((size, at) => ({
        options: [size], sku: `${sku}-${size[0]}`, barcode: null, priceCents: 2000, salePriceCents: null, costCents: null,
        weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true, allowBackorder: false,
        imageMediaId: null, isActive: true, stock: { from: 0, to: 3 }, ...(at === 0 && { id: before.variants[0].id }),
      })),
    }),
    null
  );
  return { id, sku, variants: saved.variants };
}

/** Both ledgers for a SKU: what checkout reads, and what ShipStation's sync mirrors into. */
async function stock(sku: string) {
  const { rows } = await db.query<{ on_hand: number; available: number; allocated: number }>(
    `SELECT (SELECT COALESCE(SUM(l.on_hand), 0)::int FROM inventory_levels l JOIN product_variants v ON v.id = l.variant_id
              WHERE v.store_id = $1 AND v.sku = $2) AS on_hand, i.available, i.allocated
       FROM (SELECT 1) one LEFT JOIN inventory i ON i.store_id = $1 AND i.sku = $2`,
    [storeId, sku]
  );
  return rows[0];
}

const order = async (id: string) => (await db.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];
const orderCount = async (store = storeId) =>
  Number((await db.query<{ n: string }>('SELECT COUNT(*) AS n FROM orders WHERE store_id = $1', [store])).rows[0].n);
const jobs = async (id: string) =>
  (await db.query<{ job_type: string }>(`SELECT job_type FROM job_queue WHERE payload->>'order_id' = $1`, [id])).rows.map((row) => row.job_type);

/** Add an order in one go. */
async function add(items: unknown[], over: Record<string, unknown> = {}, email = false) {
  const { quoteId } = await previewManualOrder(admin, entered(items, over), email);
  return createManualOrder(admin, quoteId);
}

/** What the merchant is told when it cannot be done. */
async function refusal(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(ManualOrderError);
  return (error as Error).message;
}

/** Release it the way the admin's route does. */
const release = (id: string) => db.query('UPDATE orders SET fulfillment_hold_released_at = NOW() WHERE id = $1', [id]);

(isLocal ? describe : describe.skip)('orders added by hand', () => {
  beforeAll(async () => {
    for (const id of [ownerId, strangerId]) {
      await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'M', 'M')`, [id, `manual-${id}@example.test`]);
    }
    for (const [id, owner] of [[storeId, ownerId], [otherStoreId, strangerId]]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo) VALUES ($1, $2, 'Manual', $3, TRUE, TRUE, TRUE)`,
        [id, owner, `manual-${id}`]
      );
    }
    await saveCredentials({
      storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: false, autoSyncInterval: '1hour',
      configuration: {
        shipFromAddress: {
          name: 'Dock', phone: '555-0100', address_line1: '1 Way', city_locality: 'Austin', state_province: 'TX',
          postal_code: '78701', country_code: 'US',
        },
      },
    });
  });

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
  });
  afterEach(() => { jest.restoreAllMocks(); });

  afterAll(async () => {
    const stores = [storeId, otherStoreId];
    for (const table of ['job_queue', 'orders', 'products', 'inventory']) {
      await db.query(`DELETE FROM ${table} WHERE store_id = ANY($1::uuid[])`, [stores]);
    }
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[ownerId, strangerId]]);
    await getPool().end();
  });

  describe('previewing', () => {
    it('prices from the database and refuses a price it is given', async () => {
      const mug = await product(9);
      const { order: priced, quoteId } = await previewManualOrder(
        admin,
        entered([{ sku: mug.sku.toLowerCase(), quantity: 2 }], { pickup: undefined, address: ADDRESS, discount_cents: 500, shipping_cents: 700, tax_cents: 165 })
      );
      expect(priced.totals).toEqual({ subtotalCents: 2500, discountCents: 500, shippingCents: 700, taxCents: 165, totalCents: 2865 });
      expect(priced.delivery).toMatchObject({ kind: 'ship', address: { country: 'US' } });
      expect(await refusal(previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1, unit_price: 1 }])))).toMatch(/unit_price/);

      const id = (await createManualOrder(admin, quoteId)).orderId;
      expect(await order(id)).toMatchObject({
        source: 'manual', created_via: 'admin', created_by: ownerId, subtotal: '25.00', discount_amount: '5.00',
        shipping_amount: '7.00', tax_amount: '1.65', total_amount: '28.65', shipping_address_line1: '1 Way', shipping_method: null,
        payment_status: 'paid', payment_method: 'cash', payment_provider: 'external', application_fee_amount: null,
        stripe_checkout_session_id: null, amount_total: null, status: 'processing', fulfillment_sync_status: 'on_hold',
      });
    });

    it('sells nothing and holds no stock', async () => {
      const mug = await product(2);
      const orders = await orderCount();
      await previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 2 }]));
      expect(await stock(mug.sku)).toEqual({ on_hand: 2, available: 2, allocated: 0 });
      expect(await orderCount()).toBe(orders);
      expect((await repriceCart({ storeId, items: [{ product_id: mug.id, quantity: 2 }] })).rejected).toEqual([]);
    });

    it('names everything that is wrong, in words an assistant can act on', async () => {
      const mug = await product(3);
      const gone = await product(0);
      const shirt = await tee();
      const said = await refusal(previewManualOrder(admin, entered([
        { sku: 'NOT-A-SKU', quantity: 1 }, { sku: mug.sku, quantity: 4 }, { sku: gone.sku, quantity: 1 }, { product_id: shirt.id, quantity: 1 },
      ])));
      expect(said).toContain('There is no product with the SKU “NOT-A-SKU” in this store.');
      expect(said).toContain(`Only 3 of Mug ${mug.sku} left in stock.`);
      expect(said).toContain(`Mug ${gone.sku} is out of stock.`);
      expect(said).toContain(`${shirt.sku}-L (Large), ${shirt.sku}-S (Small)`);
    });

    it('settles an option by its SKU or its id, never by guessing', async () => {
      const shirt = await tee();
      const small = shirt.variants.find((variant) => variant.sku.endsWith('-S'))!;
      for (const item of [{ sku: small.sku }, { product_id: shirt.id, variant_id: small.id }]) {
        const { order: priced } = await previewManualOrder(admin, entered([{ ...item, quantity: 1 }]));
        expect(priced.items[0]).toMatchObject({ sku: small.sku, variantTitle: 'Small', unitPriceCents: 2000 });
      }
      const mug = await product(1);
      expect(await refusal(previewManualOrder(admin, entered([{ sku: small.sku, product_id: mug.id, quantity: 1 }])))).toMatch(/different product/);
    });

    it('adds up two lines of the same item before asking whether there is enough', async () => {
      const mug = await product(3);
      const twice = [{ sku: mug.sku, quantity: 2 }, { product_id: mug.id, quantity: 2 }];
      expect(await refusal(previewManualOrder(admin, entered(twice)))).toContain('Only 3 of');
    });

    it.each([
      ['a negative quantity', { items: [{ sku: 'X', quantity: -1 }] }, /at least 1/],
      ['no units', { items: [{ sku: 'X', quantity: 0 }] }, /at least 1/],
      ['part of a unit', { items: [{ sku: 'X', quantity: 1.5 }] }, /whole number/],
      ['a million units', { items: [{ sku: 'X', quantity: 1e6 }] }, /999 at most/],
      ['no items', { items: [] }, /at least one item/],
      ['no payment method', { payment_method: undefined }, /payment_method/],
      ['a payment method we do not know', { payment_method: 'stripe' }, /payment_method/],
      ['a negative discount', { discount_cents: -500 }, /discount_cents/],
      ['negative shipping', { shipping_cents: -1 }, /shipping_cents/],
      ['no name', { customer: { first_name: ' ' } }, /first_name/],
      ['half an email address', { customer: { ...SAM, email: 'sam@' } }, /email address is not complete/],
      ['nothing at all', null, /./],
    ])('refuses %s', async (_what, over, message) => {
      const input = over && entered([{ sku: 'X', quantity: 1 }], over);
      expect(await refusal(previewManualOrder(admin, input))).toMatch(message);
    });

    it('refuses more of one item than an order can hold, however it is split up', async () => {
      const bolt = await product(1200);
      const line = (quantity: number) => ({ sku: bolt.sku, quantity });
      expect(await refusal(previewManualOrder(admin, entered([line(600), line(600)])))).toMatch(/comes to 1200, .* 999 of an item at most/);
      expect((await previewManualOrder(admin, entered([line(600), line(399)]))).order.items[0].quantity).toBe(999);
    });

    it('drops characters nobody can see and Postgres cannot store, and keeps line breaks in a note', async () => {
      const mug = await product(3);
      const hidden = (text: string) => `\u0000${text}\u0007\u001b\ud800`;
      const { quoteId } = await previewManualOrder(admin, entered([{ sku: hidden(mug.sku), quantity: 1 }], {
        pickup: undefined, note: hidden('Ring twice\nLeave it'),
        customer: { first_name: hidden('Sam'), last_name: hidden('Ortiz'), phone: hidden('555') },
        address: Object.fromEntries(Object.entries({ ...ADDRESS, line2: 'B', country: 'US' }).map(([key, value]) => [key, hidden(value)])),
      }));
      expect(await order((await createManualOrder(admin, quoteId)).orderId)).toMatchObject({
        customer_first_name: 'Sam', customer_last_name: 'Ortiz', customer_phone: '555', notes: 'Ring twice\nLeave it',
        shipping_address_line1: '1 Way', shipping_address_line2: 'B', shipping_city: 'Austin', shipping_state: 'TX',
        shipping_postal_code: '78701', shipping_country: 'US',
      });
      expect(await refusal(previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1 }], { customer: { first_name: '\u0000' } }))))
        .toMatch(/first_name/);
      expect(await findSellableItems(storeId, hidden(mug.sku))).toHaveLength(1);
    });

    it('refuses a discount larger than the items, and a total too large to record', async () => {
      const mug = await product(9);
      const said = await refusal(previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1 }], { discount_cents: 1251 })));
      expect(said).toBe('The discount, $12.51, is more than the items come to, $12.50.');
      const free = await add([{ sku: mug.sku, quantity: 1 }], { discount_cents: 1250 });
      expect((await order(free.orderId)).total_amount).toBe('0.00');

      const yacht = await product(999, { price: '99999999.99' });
      expect(await refusal(previewManualOrder(admin, entered([{ sku: yacht.sku, quantity: 999 }])))).toMatch(/at most/);
    });

    it('does not find another store’s product', async () => {
      const theirs = await product(5, { store: otherStoreId });
      expect(await refusal(previewManualOrder(admin, entered([{ sku: theirs.sku, quantity: 1 }])))).toMatch(/no product/);
      expect(await refusal(previewManualOrder(admin, entered([{ product_id: theirs.id, quantity: 1 }])))).toMatch(/no product/);
      expect(await findSellableItems(storeId, theirs.sku)).toEqual([]);
      expect(await findSellableItems(otherStoreId, theirs.sku)).toHaveLength(1);
    });

    it('warns about the last one, and about overselling what may be oversold', async () => {
      const mug = await product(2);
      const preorder = await product(1, { backorder: true });
      const { warnings, leftAfter, order: priced } = await previewManualOrder(
        admin, entered([{ sku: mug.sku, quantity: 2 }, { sku: preorder.sku, quantity: 3 }])
      );
      expect(warnings).toEqual([`This takes the last of Mug ${mug.sku}.`, `Mug ${preorder.sku}: 1 in stock, so this order oversells it.`]);
      expect(priced.items.map((item) => leftAfter[item.variantId!])).toEqual([0, null]);
    });
  });

  describe('how it reaches the customer', () => {
    it('asks for an address or a pickup when something has to ship', async () => {
      const mug = await product(9);
      const items = [{ sku: mug.sku, quantity: 1 }];
      expect(await refusal(previewManualOrder(admin, entered(items, { pickup: undefined })))).toMatch(/shipping address, or say it is a pickup/);
      expect(await refusal(previewManualOrder(admin, entered(items, { address: ADDRESS })))).toMatch(/either picked up or shipped/);
      expect(await refusal(previewManualOrder(admin, entered(items, { shipping_cents: 500 })))).toMatch(/no address/);
      const to = (address: object) => entered(items, { pickup: undefined, address: { ...ADDRESS, ...address } });
      expect(await refusal(previewManualOrder(admin, to({ state: 'Texas' })))).toMatch(/two letters/);
      expect((await previewManualOrder(admin, to({ state: 'tx' }))).order.delivery).toMatchObject({ address: { state: 'TX' } });
      expect((await previewManualOrder(admin, to({ state: 'Ontario', country: 'ca' }))).order.delivery).toMatchObject({
        address: { state: 'Ontario', country: 'CA' },
      });
    });

    it('makes no address up, and never sends a pickup or a service to ShipStation, even once released', async () => {
      const fake = fakeShipStation();
      const mug = await product(9);
      const service = await product(9, { ships: false });
      const pickup = await add([{ sku: mug.sku, quantity: 1 }]);
      const none = await add([{ sku: service.sku, quantity: 1 }], { pickup: undefined });
      for (const [id, method] of [[pickup.orderId, 'pickup'], [none.orderId, 'none']]) {
        expect(await order(id)).toMatchObject({
          shipping_method: method, shipping_address_line1: '', shipping_city: '', shipping_state: '',
          shipping_postal_code: '', shipping_country: null, customer_email: '',
        });
        await release(id);
        expect(await enqueueOrderPush({ orderId: id, storeId })).toEqual({ enqueued: false, reason: 'never_sent' });
        await processOrderPushJob({ order_id: id, store_id: storeId }, fake.network);
        expect((await order(id)).fulfillment_sync_status).toBe('not_applicable');
      }
      expect(fake.shipments).toEqual([]);
    });

    it('stays out of ShipStation while held, and goes once released', async () => {
      const fake = fakeShipStation();
      const mug = await product(9);
      const { orderId } = await add([{ sku: mug.sku, quantity: 2 }], { pickup: undefined, address: ADDRESS });
      expect(await jobs(orderId)).toEqual([]);
      expect(await enqueueOrderPush({ orderId, storeId })).toEqual({ enqueued: false, reason: 'on_hold' });
      await processOrderPushJob({ order_id: orderId, store_id: storeId }, fake.network);
      expect(fake.shipments).toEqual([]);

      await release(orderId);
      await processOrderPushJob({ order_id: orderId, store_id: storeId }, fake.network);
      expect(fake.shipments).toHaveLength(1);
      expect(await order(orderId)).toMatchObject({ fulfillment_sync_status: 'pushed', shipstation_shipment_id: expect.any(String) });
    });
  });

  describe('adding', () => {
    it('takes the stock from both ledgers, exactly as a checkout does', async () => {
      const [mine, theirs] = [await product(10), await product(10)];
      await add([{ sku: mine.sku, quantity: 3 }]);

      const items: ClientCartItem[] = [{ product_id: theirs.id, quantity: 3 }];
      const cart = await repriceCart({ storeId, items });
      await createPaidOrder({
        storeId, items: cart.items, totals: cart.totals, currency: 'USD',
        customer: { firstName: 'A', lastName: 'B', email: 'a@example.test', phone: '' },
        shippingAddress: { addressLine1: '1', city: 'C', state: 'TX', postalCode: '78701', country: 'US' },
        shippingMethod: null, couponId: null, stripeCheckoutSessionId: `cs_${randomUUID()}`, stripePaymentIntentId: null,
        stripeAccountId: null, amountCapturedCents: 3750, applicationFeeCents: null,
      });
      expect(await stock(mine.sku)).toEqual({ on_hand: 7, available: 7, allocated: 3 });
      expect(await stock(theirs.sku)).toEqual(await stock(mine.sku));
    });

    it('makes one order from one quote, however many times and however fast it is asked', async () => {
      const mug = await product(10);
      const { quoteId } = await previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1 }]));
      const orders = await orderCount();
      const answers = await Promise.all(Array.from({ length: 6 }, () => createManualOrder(admin, quoteId)));
      expect(new Set(answers.map((answer) => answer.orderId)).size).toBe(1);
      expect(answers.filter((answer) => !answer.alreadyExisted)).toHaveLength(1);

      // Long after the quote lapsed, a retry still finds its order.
      await db.query(`UPDATE manual_order_quotes SET expires_at = NOW() - INTERVAL '3 days' WHERE id = $1`, [quoteId]);
      await deleteLapsedQuotes();
      expect(await createManualOrder(admin, quoteId)).toMatchObject({ orderId: answers[0].orderId, alreadyExisted: true });
      expect(await orderCount()).toBe(orders + 1);
      expect((await stock(mug.sku)).on_hand).toBe(9);
    });

    it('gives orders added at the same moment different numbers', async () => {
      const mug = await product(50);
      const quotes = await Promise.all(Array.from({ length: 6 }, () => previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1 }]))));
      const others = await Promise.all(Array.from({ length: 3 }, () => product(5)));
      quotes.push(...(await Promise.all(others.map(({ sku }) => previewManualOrder(admin, entered([{ sku, quantity: 1 }]))))));
      const added = await Promise.all(quotes.map(({ quoteId }) => createManualOrder(admin, quoteId)));
      expect(new Set(added.map((one) => one.orderNumber)).size).toBe(9);
      expect((await stock(mug.sku)).on_hand).toBe(44);
    });

    it('sells the last one once when two quotes want it', async () => {
      const mug = await product(1);
      const quotes = await Promise.all([1, 2].map(() => previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1 }]))));
      const results = await Promise.allSettled(quotes.map(({ quoteId }) => createManualOrder(admin, quoteId)));
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await stock(mug.sku)).on_hand).toBe(0);
    });

    it('refuses, and says what changed, when the price, the SKU or the stock has', async () => {
      const cases: [string, (mug: { id: string; sku: string }) => string][] = [
        ['UPDATE product_variants SET base_price = 15 WHERE product_id = $1', () => 'was $12.50 and is now $15.00.'],
        [`UPDATE product_variants SET sku = sku || '-B' WHERE product_id = $1`, ({ sku }) => `was ${sku} and is now ${sku}-B.`],
        ['UPDATE inventory_levels SET on_hand = 1 WHERE product_id = $1', ({ sku }) => `Only 1 of Mug ${sku} left in stock.`],
        ['UPDATE products SET is_active = FALSE WHERE id = $1', ({ sku }) => `Mug ${sku} is no longer for sale.`],
      ];
      for (const [change, message] of cases) {
        const mug = await product(5);
        const { quoteId } = await previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 2 }]));
        const orders = await orderCount();
        await db.query(change, [mug.id]);
        const said = await refusal(createManualOrder(admin, quoteId));
        expect(said).toContain('nothing was added');
        expect(said).toContain(message(mug));
        expect(await orderCount()).toBe(orders);
      }
    });

    it('refuses a quantity that was not the one checked for stock', async () => {
      const bolt = await product(1000);
      const { quoteId } = await previewManualOrder(admin, entered([{ sku: bolt.sku, quantity: 999 }]));
      await db.query(`UPDATE manual_order_quotes SET priced = jsonb_set(priced, '{items,0,quantity}', '1200') WHERE id = $1`, [quoteId]);
      expect(await refusal(createManualOrder(admin, quoteId))).toContain(`Only 999 of Mug ${bolt.sku} can go on one order.`);
      expect((await stock(bolt.sku)).on_hand).toBe(1000);
    });

    it('goes ahead when stock moved but there is still enough', async () => {
      const mug = await product(5);
      const { quoteId } = await previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 2 }]));
      await add([{ sku: mug.sku, quantity: 2 }]);
      await createManualOrder(admin, quoteId);
      expect((await stock(mug.sku)).on_hand).toBe(1);
    });

    it('says a lapsed preview has lapsed', async () => {
      const mug = await product(5);
      const { quoteId, expiresAt } = await previewManualOrder(admin, entered([{ sku: mug.sku, quantity: 1 }]));
      const minutes = (Date.parse(expiresAt) - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(14);
      expect(minutes).toBeLessThan(16);
      await db.query('UPDATE manual_order_quotes SET expires_at = NOW() WHERE id = $1', [quoteId]);
      expect(await refusal(createManualOrder(admin, quoteId))).toMatch(/lapsed.*Preview the order again/);
    });

    it('belongs to one store, one person and one connection', async () => {
      const mug = await product(5);
      const connections = await Promise.all(['one', 'two'].map(async (client) => {
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO mcp_connections (user_id, client_id, client_name, scopes, expires_at)
           VALUES ($1, $2, 'App', '{orders:write}', NOW() + INTERVAL '1 day') RETURNING id`, [ownerId, client]);
        return { ...admin, connection: { id: rows[0].id, name: 'App' } };
      }));
      const input = entered([{ sku: mug.sku, quantity: 1 }]);
      const fromAdmin = (await previewManualOrder(admin, input)).quoteId;
      const fromApp = (await previewManualOrder(connections[0], input)).quoteId;
      const missing = 'That preview was not found. Preview the order again.';

      for (const by of [{ ...admin, storeId: otherStoreId }, { ...admin, userId: strangerId }, connections[0]]) {
        expect(await refusal(createManualOrder(by, fromAdmin))).toBe(missing);
      }
      for (const by of [admin, connections[1], { ...connections[0], storeId: otherStoreId }]) {
        expect(await refusal(createManualOrder(by, fromApp))).toBe(missing);
      }
      for (const made of [randomUUID(), 'not-an-id', '']) expect(await refusal(createManualOrder(admin, made))).toBe(missing);

      const added = await createManualOrder(connections[0], fromApp);
      expect(await order(added.orderId)).toMatchObject({ created_via: 'app: App', fulfillment_hold_reason: expect.stringContaining('Added through App.') });
      // Once spent it is still nobody else's to look up.
      expect(await refusal(createManualOrder(connections[1], fromApp))).toBe(missing);
    });

    it('keeps the customer’s details in one place, and forgets what nobody used', async () => {
      const mug = await product(5);
      const items = [{ sku: mug.sku, quantity: 1 }];
      const spent = (await previewManualOrder(admin, entered(items))).quoteId;
      const { orderId } = await createManualOrder(admin, spent);
      const lapsed = (await previewManualOrder(admin, entered(items))).quoteId;
      const fresh = (await previewManualOrder(admin, entered(items))).quoteId;
      await db.query(`UPDATE manual_order_quotes SET expires_at = NOW() - INTERVAL '2 days' WHERE id = ANY($1::uuid[])`, [[spent, lapsed]]);
      await deleteLapsedQuotes();
      const { rows } = await db.query('SELECT id, order_id, priced FROM manual_order_quotes WHERE id = ANY($1::uuid[])', [[spent, lapsed, fresh]]);
      expect(rows.map((row) => row.id).sort()).toEqual([spent, fresh].sort());
      expect(rows.find((row) => row.id === spent)).toMatchObject({ order_id: orderId, priced: {} });
    });
  });

  describe('emailing the customer', () => {
    const customer = { ...SAM, email: 'sam@example.test' };
    const mail = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
    beforeAll(() => { process.env.RESEND_API_KEY = 're_test'; process.env.EMAIL_FROM = 'shop@example.test'; });
    afterAll(() => {
      for (const [name, value] of [['RESEND_API_KEY', mail.key], ['EMAIL_FROM', mail.from]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });

    /** Run both of a shopper's emails for an order, and return what was sent. */
    async function sendBoth(id: string): Promise<Record<string, string>[]> {
      const sent: Record<string, string>[] = [];
      const post = (async (_url: unknown, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({ id: 'e' });
      }) as typeof fetch;
      const job = { order_id: id, store_id: storeId, tracking_number: null };
      await processOrderEmailJob({ ...job, notification_type: 'confirmation' }, post);
      await db.query(`UPDATE orders SET status = 'shipped', shipped_at = LOCALTIMESTAMP WHERE id = $1`, [id]);
      await processOrderEmailJob({ ...job, notification_type: 'shipped' }, post);
      return sent;
    }

    it('sends nothing unless the merchant ticked it, not even when it ships', async () => {
      const mug = await product(9);
      const quiet = await add([{ sku: mug.sku, quantity: 1 }], { customer });
      expect(quiet.emailQueued).toBe(false);
      expect(await jobs(quiet.orderId)).toEqual([]);
      await enqueueOrderEmail({ order_id: quiet.orderId, store_id: storeId, notification_type: 'confirmation', tracking_number: null });
      expect(await sendBoth(quiet.orderId)).toEqual([]);

      const loud = await add([{ sku: mug.sku, quantity: 1 }], { customer }, true);
      expect(loud.emailQueued).toBe(true);
      expect(await jobs(loud.orderId)).toEqual(['order_notification']);
      const [confirmation, shipped] = await sendBoth(loud.orderId);
      expect(confirmation.text).toContain('Pickup:\nYou are collecting this order from Manual.');
      expect(confirmation.text).not.toMatch(/Shipping/);
      expect(shipped.subject).toMatch(/shipped/);
    });

    it('needs an address to send to, and never emails for an app', async () => {
      const mug = await product(9);
      const items = [{ sku: mug.sku, quantity: 1 }];
      expect(await refusal(previewManualOrder(admin, entered(items), true))).toMatch(/add their email/);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO mcp_connections (user_id, client_id, client_name, scopes, expires_at)
         VALUES ($1, 'mail', 'App', '{orders:write}', NOW() + INTERVAL '1 day') RETURNING id`, [ownerId]);
      const app = { ...admin, connection: { id: rows[0].id, name: 'App' } };
      const { quoteId } = await previewManualOrder(app, entered(items, { customer }), true);
      const { orderId } = await createManualOrder(app, quoteId);
      expect(await jobs(orderId)).toEqual([]);
      expect((await order(orderId)).emails_shopper).toBe(false);
    });
  });

  describe('cancelling', () => {
    it('puts the stock back once, however many times it is clicked', async () => {
      const mug = await product(10);
      const { orderId } = await add([{ sku: mug.sku, quantity: 4 }]);
      expect((await stock(mug.sku)).on_hand).toBe(6);

      const answers = await Promise.all(Array.from({ length: 5 }, () => cancelManualOrder(admin, orderId)));
      expect(answers.filter((answer) => !answer.alreadyCancelled)).toHaveLength(1);
      expect((await stock(mug.sku)).on_hand).toBe(10);
      expect(await order(orderId)).toMatchObject({
        status: 'cancelled', cancelled_by: ownerId, cancelled_at: expect.any(Date), fulfillment_sync_status: 'not_applicable',
      });
      const { rows } = await db.query(
        `SELECT delta, actor_user_id FROM inventory_transactions WHERE product_id = $1 AND reason = 'return_to_stock'`, [mug.id]);
      expect(rows).toEqual([{ delta: 4, actor_user_id: ownerId }]);
    });

    it('returns each option to its own stock', async () => {
      const shirt = await tee();
      const [large, small] = ['L', 'S'].map((size) => `${shirt.sku}-${size}`);
      const { orderId } = await add([{ sku: large, quantity: 2 }, { sku: small, quantity: 1 }]);
      expect([(await stock(large)).on_hand, (await stock(small)).on_hand]).toEqual([1, 2]);
      await cancelManualOrder(admin, orderId);
      expect([(await stock(large)).on_hand, (await stock(small)).on_hand]).toEqual([3, 3]);
    });

    it('does not touch the old inventory table, which a sale can only take down to zero', async () => {
      const preorder = await product(1, { backorder: true });
      const { orderId } = await add([{ sku: preorder.sku, quantity: 3 }]);
      const sold = await stock(preorder.sku);
      expect(sold).toEqual({ on_hand: -2, available: 0, allocated: 3 });
      await cancelManualOrder(admin, orderId);
      expect(await stock(preorder.sku)).toEqual({ ...sold, on_hand: 1 });
    });

    it('still cancels when an option has been deleted, and says so', async () => {
      const shirt = await tee();
      const small = shirt.variants.find((variant) => variant.sku.endsWith('-S'))!;
      const { orderId } = await add([{ sku: small.sku, quantity: 1 }]);
      await db.query('DELETE FROM product_variants WHERE id = $1', [small.id]);
      const { stockNotes } = await cancelManualOrder(admin, orderId);
      expect(stockNotes).toEqual([expect.stringContaining('has been deleted')]);
      expect((await order(orderId)).status).toBe('cancelled');
    });

    it('stops a send that is waiting, and says when ShipStation already has it', async () => {
      const fake = fakeShipStation();
      const mug = await product(10);
      const ship = { pickup: undefined, address: ADDRESS };
      const waiting = (await add([{ sku: mug.sku, quantity: 1 }], ship)).orderId;
      await release(waiting);
      expect((await enqueueOrderPush({ orderId: waiting, storeId })).enqueued).toBe(true);
      expect((await cancelManualOrder(admin, waiting)).inShipStation).toBe('no');
      expect(await jobs(waiting)).toEqual([]);
      await processOrderPushJob({ order_id: waiting, store_id: storeId }, fake.network);
      expect(fake.shipments).toEqual([]);

      const sent = (await add([{ sku: mug.sku, quantity: 1 }], ship)).orderId;
      await release(sent);
      await processOrderPushJob({ order_id: sent, store_id: storeId }, fake.network);
      expect((await cancelManualOrder(admin, sent)).inShipStation).toBe('yes');
      expect((await cancelManualOrder(admin, sent)).inShipStation).toBe('yes');
    });

    it('waits for a send that is under way, so the merchant is not told ShipStation never had it', async () => {
      const mug = await product(10);
      const { orderId } = await add([{ sku: mug.sku, quantity: 1 }], { pickup: undefined, address: ADDRESS });
      await release(orderId);
      const fake = fakeShipStation();
      let during: string | null = null;
      const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
        during ??= await refusal(cancelManualOrder(admin, orderId));
        return fake.network.fetchImpl!(url, init);
      }) as typeof fetch;
      await processOrderPushJob({ order_id: orderId, store_id: storeId }, { ...fake.network, fetchImpl });
      expect(during).toMatch(/being sent to ShipStation right now/);
      expect(await order(orderId)).toMatchObject({ status: 'processing', fulfillment_sync_status: 'pushed' });
      expect((await cancelManualOrder(admin, orderId)).inShipStation).toBe('yes');
    });

    it('cannot slip in between a send failing and that being written down', async () => {
      const mug = await product(10);
      const { orderId } = await add([{ sku: mug.sku, quantity: 1 }], { pickup: undefined, address: ADDRESS });
      await release(orderId);
      const query = db.query.bind(db);
      let during: string | null = null;
      jest.spyOn(db, 'query').mockImplementation((async (sql: string, params?: unknown[]) => {
        if (params?.[1] === 'failed') during = await refusal(cancelManualOrder(admin, orderId));
        return query(sql, params);
      }) as typeof db.query);
      const fake = fakeShipStation();
      fake.createFaults = [400];
      await processOrderPushJob({ order_id: orderId, store_id: storeId }, fake.network);
      expect(during).toMatch(/being sent to ShipStation right now/);
      // Sent again, and cancelled while it waits: the first try may still have arrived.
      await enqueueOrderPush({ orderId, storeId });
      expect((await cancelManualOrder(admin, orderId)).inShipStation).toBe('maybe');
    });

    it('refuses one that has gone out or is finished, one paid through Stripe, and one that is not theirs', async () => {
      const mug = await product(20);
      const [shipped, finished, checkout, mine] = await Promise.all(
        [1, 2, 3, 4].map(async () => (await add([{ sku: mug.sku, quantity: 1 }])).orderId)
      );
      await db.query(`UPDATE orders SET status = 'shipped', shipped_at = LOCALTIMESTAMP WHERE id = $1`, [shipped]);
      await db.query(`UPDATE orders SET status = 'completed' WHERE id = $1`, [finished]);
      await db.query(`UPDATE orders SET source = 'checkout', payment_provider = 'stripe' WHERE id = $1`, [checkout]);
      const before = await stock(mug.sku);
      expect(await refusal(cancelManualOrder(admin, shipped))).toMatch(/has shipped/);
      expect(await refusal(cancelManualOrder(admin, finished))).toMatch(/is completed/);
      expect(await refusal(cancelManualOrder(admin, checkout))).toMatch(/Refund it in full in Stripe/);
      expect(await refusal(cancelManualOrder({ storeId: otherStoreId, userId: strangerId }, mine))).toBe('Order not found');
      expect(await stock(mug.sku)).toEqual(before);
    });
  });

  it('finds products by words in any order, an option or a whole SKU', async () => {
    const shirt = await tee();
    const found = await findSellableItems(storeId, `large ${shirt.sku}`);
    expect(found).toEqual([expect.objectContaining({ choice: 'Large', sku: `${shirt.sku}-L`, unitPriceCents: 2000, available: 3 })]);
    expect((await findSellableItems(storeId, `${shirt.sku}-s`))[0].choice).toBe('Small');
    expect(await findSellableItems(storeId, '100%_nothing')).toEqual([]);
    expect((await findSellableItems(storeId, '')).length).toBeGreaterThan(5);
  });
});
