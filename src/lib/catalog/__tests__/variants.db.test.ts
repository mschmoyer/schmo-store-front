/**
 * @jest-environment node
 */

/**
 * A variant from the editor to the parcel, against a real Postgres.
 *
 * The rules under test are locks, constraints and triggers, so none of them is mocked. Stripe and
 * ShipStation are replaced at their network edge. No real order is placed anywhere.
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

import { POST as checkoutRoute } from '@/app/api/checkout/session/route';
import { upsertProduct } from '@/app/api/onboarding/_lib/import-writer';
import { repriceCart } from '@/lib/billing/cart';
import { expireCheckout, getCheckoutSnapshot } from '@/lib/billing/checkout-sessions';
import { createPaidOrder } from '@/lib/billing/orders';
import { holdStock, lockProducts } from '@/lib/billing/reservations';
import type { ClientCartItem, PricedLineItem } from '@/lib/billing/types';
import { db } from '@/lib/database/connection';
import { postMovement, recountTo, transferStock } from '@/lib/inventory/ledger';
import { saveCredentials } from '@/lib/shipstation/credentials';
import { collectWarnings, runManualSync } from '@/lib/shipstation/manualSync';
import { enqueueOrderPush, processOrderPushJob } from '@/lib/shipstation/orderPush';
import { syncInventoryPage, syncProductsPage } from '@/lib/shipstation/sync';
import { getStripe } from '@/lib/stripe/client';

import type { SaveVariantsBody } from '../variant-schema';
import { saveVariantsSchema } from '../variant-schema';
import { allCombinations } from '../variants';
import {
  VariantSaveConflict,
  readProductVariants,
  readStorefrontVariants,
  saveProductVariants
} from '../variants.db';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const url = process.env.DATABASE_URL ?? '';
const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(url);
const ownerId = randomUUID();
/* Demo stores stay out of the platform totals another suite counts. Nothing under test reads the
 * flag; the last block repeats the journey on a normal store to show it. */
const storeId = randomUUID();
const otherStoreId = randomUUID();
const normalStoreId = randomUUID();

type Variant = SaveVariantsBody['variants'][number];

/** Insert a plain product and return its id. */
async function product(over: { stock?: number; store?: string; sku?: string; override?: number } = {}) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, base_price, override_price, stock_quantity,
                           track_inventory, requires_shipping, is_active, weight, weight_unit)
     VALUES ($1, $2::text, 'T-Shirt', $5::text, 20, $4, $3, TRUE, TRUE, TRUE, 6, 'oz') RETURNING id`,
    [over.store ?? storeId, over.sku ?? `S-${randomUUID()}`, over.stock ?? 0, over.override ?? null, randomUUID()]
  );
  return rows[0].id;
}

/** A variant as the editor sends it. */
const draft = (options: string[], over: Partial<Variant> = {}): Variant => ({
  options, sku: `V-${randomUUID()}`, barcode: null, priceCents: 2000, salePriceCents: null,
  costCents: null, weight: 6, weightUnit: 'oz', requiresShipping: true, trackInventory: true,
  allowBackorder: false, imageMediaId: null, isActive: true, ...over
});

/** Strip a stored variant back to what the editor sends. */
function resend(stored: NonNullable<Awaited<ReturnType<typeof readProductVariants>>>): SaveVariantsBody {
  return saveVariantsSchema.parse({
    version: stored.version,
    options: stored.options,
    variants: stored.variants.map(({ title: _t, imageUrl: _i, onHand: _o, available: _a, ...rest }) => rest)
  });
}

const values = (...names: string[]) => names.map((value) => ({ value, swatch: null }));

/**
 * Make a shirt in the given sizes and colours, the original variant becoming the first of them.
 *
 * @param stock - Units per combination, in the order the combinations are listed.
 */
async function shirt(stock: number[], { sizes = ['L', 'XL'], colours = ['Black', 'White'], store = storeId } = {}) {
  const productId = await product({ store });
  const before = (await readProductVariants(store, productId))!;
  const options = [
    { name: 'Size', values: values(...sizes) },
    { name: 'Color', values: values(...colours) }
  ];
  const saved = await saveProductVariants(store, productId, saveVariantsSchema.parse({
    version: before.version,
    options,
    variants: allCombinations(options).map((combination, at) => draft(combination, {
      ...(at === 0 ? { id: before.variants[0].id } : {}),
      stock: { from: 0, to: stock[at] ?? 0 }
    }))
  }), null);
  const pick = (title: string) => saved.variants.find((variant) => variant.title === title)!;
  return { productId, saved, pick };
}

/** Units on hand for a variant. */
async function onHand(variantId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    'SELECT COALESCE(SUM(on_hand), 0)::int AS n FROM inventory_levels WHERE variant_id = $1', [variantId]);
  return rows[0].n;
}

/** Active holds on a variant. */
async function held(variantId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT COALESCE(SUM(quantity), 0)::int AS n FROM checkout_reservations
      WHERE variant_id = $1 AND released_at IS NULL AND expires_at > NOW()`, [variantId]);
  return rows[0].n;
}

const stripe = { created: [] as Record<string, unknown>[], expired: [] as string[], paid: new Set<string>(), fail: false };

/** Check out through the real route. */
async function checkout(items: ClientCartItem[], over: Record<string, unknown> = {}, ip?: string) {
  (getStripe as unknown as ReturnType<typeof jest.fn>).mockReturnValue({
    checkout: { sessions: {
      create: async (params: Record<string, unknown>) => {
        if (stripe.fail) throw new Error('Stripe is down');
        stripe.created.push(params);
        return { id: `cs_${randomUUID()}`, url: 'https://stripe.test', expires_at: params.expires_at };
      },
      expire: async (id: string) => {
        if (stripe.paid.has(id)) throw new Error('Only open sessions can be expired');
        stripe.expired.push(id);
      }
    } }
  });
  const response = await checkoutRoute(new NextRequest('https://shop.test/api/checkout/session', {
    method: 'POST',
    ...(ip ? { headers: { 'x-forwarded-for': ip } } : {}),
    body: JSON.stringify({
      storeId, items,
      customer: { firstName: 'A', lastName: 'B', email: 'a@example.test' },
      shippingAddress: { addressLine1: '1 St', city: 'Austin', state: 'TX', postalCode: '78701' },
      ...over
    })
  }));
  return { status: response.status, body: await response.json() };
}

/** Write the paid order for a session, as the Stripe webhook does. */
async function pay(sessionId: string, items?: PricedLineItem[]) {
  const snapshot = (await getCheckoutSnapshot(sessionId))!;
  return createPaidOrder({
    storeId: snapshot.storeId, items: items ?? snapshot.items, totals: snapshot.totals,
    currency: snapshot.currency, customer: snapshot.customer,
    shippingAddress: snapshot.shippingAddress, shippingMethod: snapshot.shippingMethod,
    couponId: null, stripeCheckoutSessionId: sessionId, stripePaymentIntentId: `pi_${sessionId}`,
    stripeAccountId: 'acct_1', amountCapturedCents: snapshot.totals.totalCents, applicationFeeCents: null
  });
}

/** An order and its lines as stored. */
async function readOrder(orderId: string) {
  const order = await db.query<Record<string, unknown>>(
    'SELECT payment_status, fulfillment_sync_status, fulfillment_hold_reason FROM orders WHERE id = $1', [orderId]);
  const lines = await db.query<Record<string, unknown>>(
    `SELECT id, variant_id, product_sku, variant_title, variant_options, quantity, unit_price, weight, weight_unit
       FROM order_items WHERE order_id = $1 ORDER BY product_sku`, [orderId]);
  return { ...order.rows[0], lines: lines.rows };
}

/** A ShipStation that serves canned pages and records what it is sent. */
function shipStation(pages: Record<string, unknown> = {}) {
  const sent: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    if (pathname === '/v2/shipments' && init?.method === 'POST') {
      const [shipment] = JSON.parse(String(init.body)).shipments;
      sent.push(shipment);
      return Response.json({ shipments: [{ shipment_id: `se-${randomUUID()}` }] });
    }
    return Response.json(pages[pathname] ?? { shipments: [], warehouses: [] });
  }) as typeof fetch;
  return { sent, network: { fetchImpl, sleepImpl: async () => undefined } };
}

const suite = isLocal ? describe : describe.skip;

suite('product variants', () => {
  beforeAll(async () => {
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `variants-${ownerId}@example.test`, 'V']);
    for (const [id, demo] of [[storeId, true], [otherStoreId, true], [normalStoreId, false]] as const) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_public, is_demo)
         VALUES ($1, $2, 'Variants', $3, TRUE, TRUE, $4)`, [id, ownerId, `variants-${id}`, demo]);
    }
    await saveCredentials({
      storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: true, autoSyncInterval: '1hour',
      configuration: { shipFromAddress: {
        name: 'Dock', phone: '555-0100', address_line1: '1 Way', city_locality: 'Austin',
        state_province: 'TX', postal_code: '78701', country_code: 'US' } }
    });
  });

  beforeEach(() => { stripe.created = []; stripe.expired = []; stripe.paid.clear(); stripe.fail = false; });

  afterAll(async () => {
    const stores = [storeId, otherStoreId, normalStoreId];
    await db.query('DELETE FROM job_queue WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM orders WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [stores]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
  });

  describe('saving', () => {
    it('keeps the original variant, its stock and its price when options are added', async () => {
      const productId = await product({ stock: 7, override: 15 });
      const before = (await readProductVariants(storeId, productId))!;
      expect(before).toMatchObject({ options: [], variants: [{ priceCents: 2000, salePriceCents: 1500, onHand: 7 }] });

      const [original] = resend(before).variants;
      const after = await saveProductVariants(storeId, productId, {
        version: before.version,
        options: [{ name: 'Size', values: values('L', 'XL') }],
        variants: [{ ...original, options: ['L'] }, draft(['XL'])]
      }, null);

      expect(after.variants.map(({ id, title, onHand: units }) => ({ id, title, units }))).toEqual([
        { id: before.variants[0].id, title: 'L', units: 7 },
        { id: expect.any(String), title: 'XL', units: 0 }
      ]);
      const { rows } = await db.query(
        'SELECT base_price, sale_price, override_price, sku, stock_quantity FROM products WHERE id = $1', [productId]);
      expect(rows[0]).toEqual({
        base_price: '20.00', sale_price: '15.00', override_price: null, sku: original.sku, stock_quantity: 7 });
    });

    it('keeps ids, links and stock through renames, reorders and swapped names', async () => {
      const { productId, saved, pick } = await shirt([1, 2, 3, 4]);
      await db.query('UPDATE product_variants SET shipstation_product_id = $2 WHERE id = $1', [pick('L / Black').id, `ss-${productId}`]);
      const body = resend(saved);
      const [size, colour] = body.options;
      // "L" and "XL" trade names, and Color moves above Size.
      const rename: Record<string, string> = { L: 'XL', XL: 'L' };
      size.values = size.values.map((entry) => ({ ...entry, value: rename[entry.value] }));
      body.options = [colour, size];
      body.variants = body.variants.map((variant) => ({
        ...variant, options: [variant.options[1], rename[variant.options[0]]] }));

      const after = await saveProductVariants(storeId, productId, body, null);
      expect(after.variants.map(({ id, title, onHand: units }) => ({ id, title, units }))).toEqual([
        { id: pick('L / Black').id, title: 'Black / XL', units: 1 },
        { id: pick('L / White').id, title: 'White / XL', units: 2 },
        { id: pick('XL / Black').id, title: 'Black / L', units: 3 },
        { id: pick('XL / White').id, title: 'White / L', units: 4 }
      ]);
      const { rows } = await db.query('SELECT shipstation_product_id AS id FROM product_variants WHERE id = $1', [pick('L / Black').id]);
      expect(rows[0].id).toBe(`ss-${productId}`);
    });

    it('lets two variants trade SKUs, and refuses one another product has', async () => {
      const { productId, saved } = await shirt([1, 1, 1, 1]);
      const other = await product();
      const swap = resend(saved);
      [swap.variants[0].sku, swap.variants[1].sku] = [swap.variants[1].sku, swap.variants[0].sku];
      const after = await saveProductVariants(storeId, productId, swap, null);
      expect(after.variants[0].sku).toBe(saved.variants[1].sku);

      const clash = resend(after);
      clash.variants[0].sku = (await readProductVariants(storeId, other))!.variants[0].sku.toLowerCase();
      await expect(saveProductVariants(storeId, productId, clash, null)).rejects.toMatchObject({ code: 'SKU_TAKEN' });
      // The database refuses it too, whatever path it comes by.
      await expect(db.query('UPDATE product_variants SET sku = $2 WHERE id = $1', [after.variants[0].id, after.variants[1].sku]))
        .rejects.toMatchObject({ code: '23P01' });
      await expect(db.query('UPDATE product_variants SET sku = upper($2) WHERE id = $1', [after.variants[0].id, after.variants[1].sku]))
        .rejects.toMatchObject({ code: '23P01' });
    });

    it('refuses a save made from a page that is out of date, but not because something sold', async () => {
      const { productId, saved, pick } = await shirt([5, 5, 5, 5]);
      await postMovement({ storeId, productId, variantId: pick('L / Black').id, delta: -2, reason: 'sale' });

      const first = resend(saved);
      first.variants[0].priceCents = 2500;
      first.variants[0].stock = { from: 5, to: 15 };
      const after = await saveProductVariants(storeId, productId, first, null);
      // Ten were added. The two sold meanwhile stay sold.
      expect(after.variants[0]).toMatchObject({ priceCents: 2500, onHand: 13 });

      await expect(saveProductVariants(storeId, productId, resend(saved), null)).rejects.toMatchObject({ code: 'STALE' });
      expect((await readProductVariants(storeId, productId))!.variants[0].priceCents).toBe(2500);
    });

    it('names the variants a removal takes, and accounts for their stock', async () => {
      const { productId, saved, pick } = await shirt([1, 2, 3, 4]);
      const body = resend(saved);
      body.options[0].values = body.options[0].values.filter((entry) => entry.value !== 'XL');
      body.variants = body.variants.filter((variant) => variant.options[0] !== 'XL');

      const refused = await saveProductVariants(storeId, productId, body, null).catch((error) => error);
      expect(refused).toBeInstanceOf(VariantSaveConflict);
      expect(refused.removed.map(({ title, onHand: units }: { title: string; onHand: number }) => [title, units]))
        .toEqual([['XL / Black', 3], ['XL / White', 4]]);
      expect((await readProductVariants(storeId, productId))!.variants).toHaveLength(4);

      const after = await saveProductVariants(storeId, productId, { ...body, confirmRemoval: true }, null);
      expect(after.variants).toHaveLength(2);
      const { rows } = await db.query(
        `SELECT delta FROM inventory_transactions WHERE variant_id = $1 AND reason = 'write_off'`, [pick('XL / Black').id]);
      expect(rows).toEqual([{ delta: -3 }]);
      expect((await db.query('SELECT stock_quantity AS n FROM products WHERE id = $1', [productId])).rows[0].n).toBe(3);
    });

    it('goes back to a single variant and works as an ordinary product again', async () => {
      const { productId, saved } = await shirt([3, 0, 0, 0]);
      const [kept] = resend(saved).variants;
      const after = await saveProductVariants(storeId, productId, {
        version: saved.version, options: [], variants: [{ ...kept, options: [], priceCents: 3100 }], confirmRemoval: true
      }, null);
      expect(after).toMatchObject({ options: [], variants: [{ id: kept.id, title: 'Default Title', onHand: 3 }] });

      await db.query('UPDATE products SET base_price = 42 WHERE id = $1', [productId]);
      expect((await readProductVariants(storeId, productId))!.variants[0].priceCents).toBe(4200);
    });

    it('keeps the last variant’s own reorder point, low-stock level and link when options go', async () => {
      const { productId, saved, pick } = await shirt([1, 5, 1, 1]);
      const kept = pick(saved.variants[1].title);
      await db.query(`UPDATE product_variants SET reorder_point = 10, low_stock_threshold = 7,
                             shipstation_product_id = $2 WHERE id = $1`, [kept.id, `keep-${productId}`]);
      const current = resend((await readProductVariants(storeId, productId))!);
      const only = current.variants.find((variant) => variant.id === kept.id)!;
      await saveProductVariants(storeId, productId, {
        ...current, options: [], confirmRemoval: true, variants: [{ ...only, options: [] }] }, null);
      // Any later write to the product copies it over the variant. A sale is one; so is a rename.
      await postMovement({ storeId, productId, delta: -1, reason: 'damage' });
      await db.query(`UPDATE products SET cost_price = 3 WHERE id = $1`, [productId]);
      const { rows } = await db.query(
        'SELECT id, reorder_point, low_stock_threshold, shipstation_product_id AS link FROM product_variants WHERE product_id = $1', [productId]);
      expect(rows).toEqual([{ id: kept.id, reorder_point: 10, low_stock_threshold: 7, link: `keep-${productId}` }]);
    });

    it('can sell stock counted before tracking was turned on', async () => {
      const id = await product();
      await db.query('UPDATE products SET track_inventory = FALSE WHERE id = $1', [id]);
      await db.query('UPDATE products SET stock_quantity = 50 WHERE id = $1', [id]);
      await db.query('UPDATE products SET track_inventory = TRUE WHERE id = $1', [id]);
      const ask = (quantity: number) => repriceCart({ storeId, items: [{ product_id: id, quantity }] });
      expect((await ask(50)).rejected).toEqual([]);
      expect((await ask(51)).rejected).toMatchObject([{ reason: 'insufficient_stock', available: 50 }]);
    });

    it('keeps one store out of another', async () => {
      const mine = await shirt([1, 1, 1, 1]);
      const theirs = await shirt([1, 1, 1, 1], { store: otherStoreId });
      expect(await readProductVariants(otherStoreId, mine.productId)).toBeNull();
      expect(await readStorefrontVariants(otherStoreId, mine.productId)).toBeNull();
      await expect(saveProductVariants(otherStoreId, mine.productId, resend(mine.saved), null))
        .rejects.toMatchObject({ status: 404 });

      const body = resend(mine.saved);
      body.variants[0].id = theirs.saved.variants[0].id;
      await expect(saveProductVariants(storeId, mine.productId, { ...body, confirmRemoval: true }, null)).rejects.toThrow('does not belong');
      await expect(postMovement({ storeId, productId: mine.productId, variantId: theirs.saved.variants[0].id, delta: 5, reason: 'correction' }))
        .rejects.toThrow('does not belong');
    });

    it('saves, edits and reads 2,048 variants, and no more', async () => {
      const productId = await product();
      const before = (await readProductVariants(storeId, productId))!;
      const names = (prefix: string, count: number) => values(...Array.from({ length: count }, (_, at) => `${prefix}${at}`));
      const options = [
        { name: 'A', values: names('a', 16) }, { name: 'B', values: names('b', 16) }, { name: 'C', values: names('c', 8) }
      ];
      const body = saveVariantsSchema.parse({
        version: before.version, options,
        variants: allCombinations(options).map((combination, at) => draft(combination, {
          ...(at === 0 ? { id: before.variants[0].id } : {}), priceCents: 1000 + at, stock: { from: 0, to: 1 } }))
      });
      const started = Date.now();
      const saved = await saveProductVariants(storeId, productId, body, null);
      const created = Date.now() - started;
      expect(saved.variants).toHaveLength(2048);
      expect(new Set(saved.variants.map((variant) => variant.title)).size).toBe(2048);
      expect((await db.query('SELECT stock_quantity AS n FROM products WHERE id = $1', [productId])).rows[0].n).toBe(2048);

      const edit = resend(saved);
      edit.variants.forEach((variant) => { variant.priceCents += 1; });
      const editing = Date.now();
      await saveProductVariants(storeId, productId, edit, null);
      const edited = Date.now() - editing;
      process.stdout.write(`2,048 variants: created in ${created} ms, edited in ${edited} ms\n`);
      expect(created).toBeLessThan(30_000);
      expect(edited).toBeLessThan(30_000);

      expect(() => allCombinations([...options.slice(0, 2), { values: names('c', 9) }])).toThrow('2,304 variants');
      await expect(db.query(
        `INSERT INTO product_variants (store_id, product_id, option_key, sku, base_price) VALUES ($1, $2, 'x', $3, 1)`,
        [storeId, productId, randomUUID()])).rejects.toThrow('at most 2,048');
    }, 90_000);
  });

  describe('stock', () => {
    it('refuses to guess which variant a stock change is for', async () => {
      const { productId, pick } = await shirt([4, 4, 4, 4]);
      await expect(postMovement({ storeId, productId, delta: 1, reason: 'correction' })).rejects.toThrow('several variants');
      await expect(db.query('UPDATE products SET stock_quantity = 99 WHERE id = $1', [productId])).rejects.toThrow('several variants');

      await db.transaction((tx) => recountTo({ storeId, productId, variantId: pick('XL / White').id, reason: 'cycle_count' }, 9, tx));
      expect(await onHand(pick('XL / White').id)).toBe(9);
      expect(await onHand(pick('XL / Black').id)).toBe(4);
    });

    it('moves only the variant named between locations', async () => {
      const { productId, pick } = await shirt([4, 4, 4, 4]);
      const { rows: [from] } = await db.query<{ id: string }>(
        'SELECT id FROM inventory_locations WHERE store_id = $1 AND is_default', [storeId]);
      const { rows: [to] } = await db.query<{ id: string }>(
        `INSERT INTO inventory_locations (store_id, code, name) VALUES ($1, $2, 'Second') RETURNING id`, [storeId, randomUUID().slice(0, 8)]);
      await transferStock({ storeId, productId, variantId: pick('L / Black').id, fromLocationId: from.id, toLocationId: to.id, quantity: 3 });
      const { rows } = await db.query<{ variant_id: string; on_hand: number }>(
        'SELECT variant_id, on_hand FROM inventory_levels WHERE location_id = $1', [to.id]);
      expect(rows).toEqual([{ variant_id: pick('L / Black').id, on_hand: 3 }]);
    });
  });

  describe('the cart', () => {
    it('prices exactly the variant chosen, and keeps two sizes as two lines', async () => {
      const { productId, saved, pick } = await shirt([5, 5, 5, 5]);
      const body = resend(saved);
      body.variants.find((variant) => variant.options.join() === 'XL,Black')!.priceCents = 2600;
      await saveProductVariants(storeId, productId, body, null);

      const priced = await repriceCart({ storeId, items: [
        { product_id: productId, variant_id: pick('L / Black').id, quantity: 1 },
        { product_id: productId, variant_id: pick('XL / Black').id, quantity: 2 },
        { product_id: productId, variant_id: pick('XL / Black').id, quantity: 1 }
      ] });
      expect(priced.rejected).toEqual([]);
      expect(priced.items.map(({ sku, variantTitle, unitPriceCents, quantity }) => ({ sku, variantTitle, unitPriceCents, quantity }))).toEqual([
        { sku: pick('L / Black').sku, variantTitle: 'L / Black', unitPriceCents: 2000, quantity: 1 },
        { sku: pick('XL / Black').sku, variantTitle: 'XL / Black', unitPriceCents: 2600, quantity: 3 }
      ]);
    });

    it('asks for a choice instead of making one, and still accepts an old cart for a plain product', async () => {
      const { productId, saved } = await shirt([5, 5, 5, 5]);
      const plain = await product({ stock: 1 });
      const theirs = await shirt([5, 5, 5, 5], { store: otherStoreId });
      const reason = async (item: ClientCartItem) => (await repriceCart({ storeId, items: [item] })).rejected[0]?.reason;

      expect(await reason({ product_id: productId, quantity: 1 })).toBe('choice_required');
      // The product row repeats its first variant's SKU, so that is not a choice either.
      expect(await reason({ product_id: saved.variants[0].sku, quantity: 1 })).toBe('choice_required');
      expect(await reason({ product_id: productId, variant_id: theirs.saved.variants[0].id, quantity: 1 })).toBe('variant_unavailable');
      expect(await reason({ product_id: plain, variant_id: saved.variants[0].id, quantity: 1 })).toBe('variant_unavailable');
      expect(await reason({ product_id: productId, variant_id: 'nonsense', quantity: 1 })).toBe('variant_unavailable');
      expect(await reason({ product_id: plain, quantity: 1 })).toBeUndefined();
      expect(await reason({ product_id: plain, quantity: 2 })).toBe('insufficient_stock');
    });

    it('sells past zero only the variant set to allow it, and never a hidden one', async () => {
      const { productId, saved, pick } = await shirt([0, 0, 9, 0]);
      const body = resend(saved);
      body.variants[0].allowBackorder = true;
      body.variants[2].isActive = false;
      await saveProductVariants(storeId, productId, body, null);
      const { items, rejected } = await repriceCart({ storeId, items: saved.variants.map((variant) => ({
        product_id: productId, variant_id: variant.id, quantity: 1 })) });
      expect(items.map((item) => item.variantId)).toEqual([pick('L / Black').id]);
      expect(rejected.map((line) => [line.variantId, line.reason]).sort()).toEqual([
        [pick('L / White').id, 'out_of_stock'], [pick('XL / Black').id, 'inactive'], [pick('XL / White').id, 'out_of_stock']
      ].sort());
      const shop = (await readStorefrontVariants(storeId, productId))!;
      expect(shop.variants.map((variant) => [variant.options.join(' / '), variant.available])).toEqual([
        ['L / Black', true], ['L / White', false], ['XL / White', false]]);
    });
  });

  describe('holding stock', () => {
    const one = (variant: { id: string }, productId: string): ClientCartItem[] =>
      [{ product_id: productId, variant_id: variant.id, quantity: 1 }];

    it('gives the last unit to one of many shoppers who check out at once', async () => {
      const { productId, pick } = await shirt([1, 5, 5, 5]);
      const last = pick('L / Black');
      const results = await Promise.all(Array.from({ length: 6 }, () => checkout(one(last, productId))));
      expect(results.map((result) => result.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
      expect(stripe.created).toHaveLength(1);
      expect(await held(last.id)).toBe(1);
      expect((await checkout(one(pick('L / White'), productId))).status).toBe(200);
    });

    it('waits for a checkout that is halfway through taking the last unit', async () => {
      const { productId, pick } = await shirt([1, 0, 0, 0]);
      const variantId = pick('L / Black').id;
      const line = { productId, variantId, sku: '', name: 'T-Shirt', unitPriceCents: 0, quantity: 1,
        lineTotalCents: 0, imageUrl: null, categoryId: null, requiresShipping: true };
      let second: Promise<unknown> = Promise.resolve();
      await db.transaction(async (tx) => {
        await lockProducts(tx, storeId, [line]);
        await tx.query(
          `INSERT INTO checkout_reservations (store_id, hold_id, product_id, variant_id, quantity, expires_at)
           VALUES ($1, $2, $3, $4, 1, NOW() + INTERVAL '1 hour')`, [storeId, randomUUID(), productId, variantId]);
        // The second shopper starts now, while the first one's hold is written but not yet visible.
        second = holdStock({ storeId, holdId: randomUUID(), sessionExpiresAtSeconds: Date.now() / 1000 + 3600, items: [line] });
        const outcome = await Promise.race([second.then(() => 'went ahead'), new Promise((done) => setTimeout(() => done('waited'), 300))]);
        expect(outcome).toBe('waited');
      });
      expect(await second).toMatchObject([{ reason: 'out_of_stock' }]);
      expect(await held(variantId)).toBe(1);
    });

    it('holds for as long as the payment page works, and lapses with nothing running', async () => {
      const { productId, pick } = await shirt([1, 0, 0, 0]);
      const { body } = await checkout(one(pick('L / Black'), productId));
      const { rows } = await db.query<{ minutes: number }>(
        `SELECT EXTRACT(EPOCH FROM expires_at - NOW()) / 60 AS minutes FROM checkout_reservations WHERE hold_id = $1`, [body.data.holdId]);
      expect(Number(rows[0].minutes)).toBeGreaterThan(69);
      expect(Number(rows[0].minutes)).toBeLessThanOrEqual(70);

      await db.query(`UPDATE checkout_reservations SET expires_at = NOW() - INTERVAL '1 second' WHERE hold_id = $1`, [body.data.holdId]);
      expect((await checkout(one(pick('L / Black'), productId))).status).toBe(200);
    });

    it('gives units back when Stripe says the session expired, but not once it was paid', async () => {
      const { productId, pick } = await shirt([2, 0, 0, 0]);
      const variant = pick('L / Black');
      const lapsed = (await checkout(one(variant, productId))).body.data.sessionId;
      expect(await expireCheckout(lapsed)).toBe(true);
      expect(await expireCheckout(lapsed)).toBe(false);
      expect(await held(variant.id)).toBe(0);

      const paid = (await checkout(one(variant, productId))).body.data.sessionId;
      await pay(paid);
      expect(await expireCheckout(paid)).toBe(false);
      expect((await getCheckoutSnapshot(paid))!.status).toBe('completed');
      expect(await onHand(variant.id)).toBe(1);
    });

    it('lets a shopper who went back buy the unit they were holding, unless they already paid for it', async () => {
      const { productId, pick } = await shirt([1, 0, 0, 0]);
      const items = one(pick('L / Black'), productId);
      const first = (await checkout(items)).body.data;
      const again = await checkout(items, { previousHoldId: first.holdId });
      expect(again.status).toBe(200);
      expect(stripe.expired).toEqual([first.sessionId]);

      stripe.paid.add(again.body.data.sessionId);
      expect((await checkout(items, { previousHoldId: again.body.data.holdId })).status).toBe(409);
      expect((await checkout(items, { previousHoldId: randomUUID() })).status).toBe(409);
      expect(await held(pick('L / Black').id)).toBe(1);
    });

    it('gives units back when Stripe refuses the session', async () => {
      const { productId, pick } = await shirt([1, 0, 0, 0]);
      stripe.fail = true;
      jest.spyOn(console, 'error').mockImplementationOnce(() => undefined);
      expect((await checkout(one(pick('L / Black'), productId))).status).toBe(500);
      expect(await held(pick('L / Black').id)).toBe(0);
    });

    it('stops one address holding a shop many times over, and nobody else', async () => {
      const { productId, pick } = await shirt([500, 0, 0, 0]);
      const line = [{ product_id: productId, variant_id: pick('L / Black').id, quantity: 1 }];
      const ip = '203.0.113.7';
      const open: string[] = [];
      for (let n = 0; n < 10; n += 1) {
        const { status, body } = await checkout(line, {}, ip);
        expect(status).toBe(200);
        open.push(body.data.sessionId);
      }
      const refused = await checkout(line, {}, ip);
      expect(refused).toMatchObject({ status: 429, body: { code: 'TOO_MANY_CHECKOUTS' } });
      expect(await held(pick('L / Black').id)).toBe(10);
      expect((await checkout(line, {}, '203.0.113.8')).status).toBe(200);
      // A finished checkout makes room, and so does one whose session expired.
      await pay(open[0]);
      expect((await checkout(line, {}, ip)).status).toBe(200);
      await expireCheckout(open[1]);
      expect((await checkout(line, {}, ip)).status).toBe(200);
      const { rows } = await db.query<{ client_key: string }>(
        'SELECT DISTINCT client_key FROM checkout_reservations WHERE product_id = $1', [productId]);
      expect(JSON.stringify(rows)).not.toContain('203.0.113');
    });

    it('holds no more of one item than the shop lets a shopper pick, however it is split', async () => {
      const { productId, pick } = await shirt([500, 0, 0, 0]);
      const line = (quantity: number) => ({ product_id: productId, variant_id: pick('L / Black').id, quantity });
      expect(await checkout([line(60), line(40)])).toMatchObject({ status: 400, body: { code: 'ORDER_TOO_LARGE' } });
      expect(await held(pick('L / Black').id)).toBe(0);
      expect((await checkout([line(99)])).status).toBe(200);
    });

    it('will not remove a variant someone is paying for', async () => {
      const { productId, saved, pick } = await shirt([1, 1, 1, 1]);
      await checkout(one(pick('XL / White'), productId));
      const body = resend(saved);
      body.variants = body.variants.slice(0, 3);
      await expect(saveProductVariants(storeId, productId, { ...body, confirmRemoval: true }, null))
        .rejects.toMatchObject({ code: 'IN_CHECKOUT' });
    });
  });

  describe('the paid order', () => {
    beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
    afterEach(() => { (console.error as unknown as { mockRestore: () => void }).mockRestore(); });

    /** Check out one unit and return the session. */
    const buy = async (productId: string, variantId: string | null) =>
      (await checkout([{ product_id: productId, variant_id: variantId, quantity: 1 }])).body.data.sessionId as string;

    it('is written once however often, or at once, Stripe reports it', async () => {
      const { productId, pick } = await shirt([3, 0, 0, 0]);
      const session = await buy(productId, pick('L / Black').id);
      const orders = await Promise.all([pay(session), pay(session), pay(session)]);
      orders.push(await pay(session));
      expect(new Set(orders.map((order) => order.orderId)).size).toBe(1);
      expect(orders.filter((order) => !order.alreadyExisted)).toHaveLength(1);
      expect(await onHand(pick('L / Black').id)).toBe(2);
      expect(await held(pick('L / Black').id)).toBe(0);
    });

    it('keeps what was sold when the product is edited afterwards, and cannot be rewritten', async () => {
      const { productId, pick } = await shirt([3, 0, 0, 0]);
      const variant = pick('L / Black');
      const { orderId } = await pay(await buy(productId, variant.id));
      const latest = resend((await readProductVariants(storeId, productId))!);
      latest.options[0].values[0].value = 'Large';
      latest.variants.forEach((entry) => { if (entry.options[0] === 'L') entry.options[0] = 'Large'; });
      Object.assign(latest.variants[0], { sku: `NEW-${randomUUID()}`, priceCents: 9900, weight: 99 });
      await saveProductVariants(storeId, productId, latest, null);

      expect((await readOrder(orderId)).lines).toEqual([expect.objectContaining({
        variant_id: variant.id, product_sku: variant.sku, variant_title: 'L / Black', unit_price: '20.00', weight: '6.000',
        variant_options: [{ name: 'Size', value: 'L' }, { name: 'Color', value: 'Black' }]
      })]);
      await expect(db.query(`UPDATE order_items SET product_sku = 'other' WHERE order_id = $1`, [orderId]))
        .rejects.toThrow('cannot be changed');
    });

    it('is recorded and held back when stock ran out, and goes only once released', async () => {
      const { productId, pick } = await shirt([1, 0, 0, 0]);
      const variant = pick('L / Black');
      const session = await buy(productId, variant.id);
      await postMovement({ storeId, productId, variantId: variant.id, delta: -1, reason: 'damage' });
      const order = await pay(session);
      expect(await readOrder(order.orderId)).toMatchObject({
        payment_status: 'paid', fulfillment_sync_status: 'on_hold',
        fulfillment_hold_reason: expect.stringContaining('T-Shirt (L / Black) is out of stock'),
        lines: [{ product_sku: variant.sku }]
      });
      expect(await onHand(variant.id)).toBe(-1);

      const fake = shipStation();
      expect(await enqueueOrderPush({ orderId: order.orderId, storeId })).toEqual({ enqueued: false, reason: 'on_hold' });
      expect(await processOrderPushJob({ order_id: order.orderId, store_id: storeId }, fake.network)).toBe(true);
      expect(fake.sent).toEqual([]);

      await db.query('UPDATE orders SET fulfillment_hold_released_at = NOW() WHERE id = $1', [order.orderId]);
      await processOrderPushJob({ order_id: order.orderId, store_id: storeId }, fake.network);
      expect(fake.sent).toHaveLength(1);
    });

    it('is held when it was paid after its hold lapsed and someone else has the unit', async () => {
      const { productId, pick } = await shirt([1, 0, 0, 0]);
      const late = await buy(productId, pick('L / Black').id);
      await db.query(`UPDATE checkout_reservations SET expires_at = NOW() - INTERVAL '1 second' WHERE stripe_checkout_session_id = $1`, [late]);
      const winner = await buy(productId, pick('L / Black').id);
      expect((await pay(late)).holdReason).toContain('out of stock');
      // The unit went to the shopper who holds it... whose parcel is now the one that is short.
      expect(await held(pick('L / Black').id)).toBe(1);
      expect((await pay(winner)).holdReason).toContain('out of stock');
    });

    it('is held, not substituted, when its variant was deleted or given another SKU', async () => {
      const { productId, saved, pick } = await shirt([5, 5, 5, 5]);
      const gone = await buy(productId, pick('XL / White').id);
      const changed = await buy(productId, pick('L / Black').id);
      await db.query('DELETE FROM product_variants WHERE id = $1', [pick('XL / White').id]);
      await db.query('UPDATE product_variants SET sku = $2 WHERE id = $1', [pick('L / Black').id, `NEW-${randomUUID()}`]);

      const first = await pay(gone);
      expect(first.holdReason).toContain('was deleted');
      expect((await readOrder(first.orderId)).lines[0]).toMatchObject({ product_sku: pick('XL / White').sku, variant_title: 'XL / White' });
      const second = await pay(changed);
      expect(second.holdReason).toContain(`sold as ${saved.variants[0].sku}`);
    });

    it('settles a checkout priced before variants existed by its SKU, or holds it', async () => {
      const { productId, saved, pick } = await shirt([5, 5, 5, 5]);
      const legacy = async (sku: string) => {
        const session = await buy(productId, pick('L / Black').id);
        const { items: [line] } = (await getCheckoutSnapshot(session))!;
        const { variantId: _v, variantTitle: _t, variantOptions: _o, weight: _w, weightUnit: _u, barcode: _b, ...old } = line;
        return pay(session, [{ ...old, sku }]);
      };
      const known = await legacy(saved.variants[2].sku);
      expect(known.holdReason).toBeNull();
      expect((await readOrder(known.orderId)).lines[0]).toMatchObject({ variant_id: saved.variants[2].id, product_sku: saved.variants[2].sku });
      const unknown = await legacy('NO-SUCH-SKU');
      expect(unknown.holdReason).toContain('no longer matches');
      expect((await readOrder(unknown.orderId)).lines[0]).toMatchObject({ variant_id: null, product_sku: 'NO-SUCH-SKU' });
    });

    it('returns a removed line to the variant it came from', async () => {
      const { productId, pick } = await shirt([3, 3, 3, 3]);
      const { orderId } = await pay(await buy(productId, pick('XL / Black').id));
      expect(await onHand(pick('XL / Black').id)).toBe(2);
      await db.query('DELETE FROM order_items WHERE order_id = $1', [orderId]);
      expect(await onHand(pick('XL / Black').id)).toBe(3);
    });
  });

  describe('ShipStation', () => {
    it('is sent the SKU, name and weight sold, each line under its own id', async () => {
      const { productId, pick } = await shirt([5, 5, 5, 5]);
      const { body } = await checkout(['L / Black', 'XL / Black'].map((title) => ({
        product_id: productId, variant_id: pick(title).id, quantity: 1 })));
      const { orderId } = await pay(body.data.sessionId);
      await db.query('UPDATE product_variants SET weight = 500 WHERE product_id = $1', [productId]);
      const fake = shipStation();
      await processOrderPushJob({ order_id: orderId, store_id: storeId }, fake.network);
      const { items, packages } = fake.sent[0] as { items: Record<string, unknown>[]; packages: { weight: { value: number } }[] };
      expect(items.map((item) => [item.name, item.sku]).sort()).toEqual([
        ['T-Shirt (L / Black)', pick('L / Black').sku], ['T-Shirt (XL / Black)', pick('XL / Black').sku]]);
      expect(new Set(items.map((item) => item.external_order_item_id)).size).toBe(2);
      expect(packages[0].weight.value).toBe(12);
    });

    it('counts stock onto the variant with that SKU and no other', async () => {
      const { pick } = await shirt([1, 1, 1, 1]);
      const fake = shipStation({ '/v2/inventory': { inventory: [{ sku: pick('XL / Black').sku, on_hand: 12, available: 10, allocated: 2 }] } });
      await syncInventoryPage('key', storeId, 1, fake.network);
      await syncInventoryPage('key', storeId, 1, fake.network);
      expect(await Promise.all(['L / Black', 'XL / Black'].map((title) => onHand(pick(title).id)))).toEqual([1, 12]);
      const { rows } = await db.query('SELECT available FROM inventory_levels WHERE variant_id = $1', [pick('XL / Black').id]);
      expect(rows).toEqual([{ available: 10 }]);
      // Twelve on the shelf, two already promised to ShipStation orders: ten can be sold.
      const { rows: [{ product_id: productId }] } = await db.query<{ product_id: string }>(
        'SELECT product_id FROM product_variants WHERE id = $1', [pick('XL / Black').id]);
      const { rejected } = await repriceCart({ storeId, items: [{ product_id: productId, variant_id: pick('XL / Black').id, quantity: 11 }] });
      expect(rejected).toMatchObject([{ reason: 'insufficient_stock', available: 10 }]);
    });

    it('links a variant SKU instead of importing a second product, and leaves a contradiction alone', async () => {
      const { productId, pick } = await shirt([1, 1, 1, 1]);
      const count = async () => (await db.query('SELECT COUNT(*)::int AS n FROM products WHERE store_id = $1', [storeId])).rows[0].n;
      const before = await count();
      const feed = (sku: string, id: string) =>
        shipStation({ '/v2/products': { products: [{ product_id: id, sku, name: 'From ShipStation', price: { amount: 1 } }] } }).network;
      const id = `ss-${productId}`;
      await syncProductsPage('key', storeId, 1, feed(pick('XL / Black').sku, id));
      expect(await count()).toBe(before);
      const read = async (title: string) => (await db.query(
        'SELECT shipstation_product_id AS id, base_price FROM product_variants WHERE id = $1', [pick(title).id])).rows[0];
      expect(await read('XL / Black')).toEqual({ id, base_price: '20.00' });

      const quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { warnings } = await syncProductsPage('key', storeId, 1, feed(pick('L / Black').sku, id));
      quiet.mockRestore();
      expect(warnings).toEqual([expect.stringContaining(`was linked to ${pick('XL / Black').sku}`)]);
      expect(await read('L / Black')).toEqual({ id: null, base_price: '20.00' });
      expect(await count()).toBe(before);
    });

    describe('when the two sides disagree about a SKU', () => {
      const record = (product_id: string, sku: string) => ({ product_id, sku, name: 'From ShipStation', price: { amount: 1 } });
      const feed = async (...products: Record<string, unknown>[]) => {
        const quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const result = await syncProductsPage('key', storeId, 1, shipStation({ '/v2/products': { products } }).network);
        quiet.mockRestore();
        return result;
      };
      const stockFeed = (sku: string, on_hand: number) =>
        syncInventoryPage('key', storeId, 1, shipStation({ '/v2/inventory': { inventory: [{ sku, on_hand, available: on_hand }] } }).network);
      const linkOf = async (variantId: string) => (await db.query<{ id: string | null }>(
        'SELECT shipstation_product_id AS id FROM product_variants WHERE id = $1', [variantId])).rows[0].id;
      const productsWith = async (sku: string) => (await db.query<{ n: number }>(
        'SELECT COUNT(*)::int AS n FROM products WHERE store_id = $1 AND lower(sku) = lower($2)', [storeId, sku])).rows[0].n;

      it('treats a different letter case as the same SKU', async () => {
        const { productId, pick } = await shirt([1, 1, 1, 1]);
        const xl = pick('XL / Black');
        const shouted = xl.sku.toUpperCase();
        expect(shouted).not.toBe(xl.sku);
        expect(await feed(record('case-1', shouted))).toMatchObject({ added: 0, updated: 1, warnings: [] });
        expect(await linkOf(xl.id)).toBe('case-1');
        expect(await productsWith(shouted)).toBe(0);
        await stockFeed(shouted, 9);
        expect(await onHand(xl.id)).toBe(9);

        // A cart naming the SKU, and a rename of nothing but the case while someone pays.
        const { items: priced } = await repriceCart({ storeId, items: [{ product_id: shouted, quantity: 1 }] });
        expect(priced[0]).toMatchObject({ variantId: xl.id });
        const { body } = await checkout([{ product_id: productId, variant_id: xl.id, quantity: 1 }]);
        const session = body.data.sessionId;
        await db.query('UPDATE product_variants SET sku = $2 WHERE id = $1', [xl.id, shouted]);
        const { orderId, holdReason } = await pay(session);
        expect(holdReason).toBeNull();
        expect((await readOrder(orderId)).lines[0]).toMatchObject({ variant_id: xl.id, product_sku: xl.sku });
      });

      it('links a plain product by SKU whatever its case, and keeps it a draft', async () => {
        const sku = `Sheet-${randomUUID()}`;
        const id = await product({ sku });
        await db.query(`UPDATE products SET status = 'draft' WHERE id = $1`, [id]);
        expect(await feed(record('case-2', sku.toUpperCase()))).toMatchObject({ added: 0, updated: 1 });
        expect((await db.query('SELECT status, is_active, shipstation_product_id AS link FROM products WHERE id = $1', [id])).rows)
          .toEqual([{ status: 'draft', is_active: false, link: 'case-2' }]);
      });

      it('says so when a linked SKU was changed on one side, and guesses nothing', async () => {
        const { pick } = await shirt([4, 4, 4, 4]);
        const xl = pick('XL / Black');
        await feed(record('moved-1', xl.sku));
        const renamed = `R-${randomUUID()}`;
        for (let pass = 0; pass < 2; pass += 1) {
          const { added, warnings } = await feed(record('moved-1', renamed));
          expect(added).toBe(0);
          expect(warnings).toEqual([`${xl.sku} here is ${renamed} in ShipStation, so its stock is not updating. Make them match.`]);
        }
        await stockFeed(renamed, 50);
        expect(await onHand(xl.id)).toBe(4);
        expect(await productsWith(renamed)).toBe(0);

        await db.query('UPDATE product_variants SET sku = $2 WHERE id = $1', [xl.id, renamed]);
        expect((await feed(record('moved-1', renamed))).warnings).toEqual([]);
        await stockFeed(renamed, 50);
        expect(await onHand(xl.id)).toBe(50);
      });

      it('imports a size as that size when the onboarding import is run again', async () => {
        const { saved, pick } = await shirt([1, 1, 1, 1]);
        const { sku, id } = pick('XL / White');
        const again = (product_id: string | undefined, named: string) =>
          upsertProduct({ product_id, sku: named, name: 'From ShipStation' } as never, storeId, 5);
        expect(await again(undefined, sku)).toBe(true);
        expect(await linkOf(id)).toBeNull();
        expect(await again('on-1', sku.toUpperCase())).toBe(true);
        expect(await linkOf(id)).toBe('on-1');
        expect(await again('on-2', saved.variants[0].sku)).toBe(true);
        expect(await productsWith(sku)).toBe(0);
        expect((await db.query('SELECT name, stock_quantity FROM products WHERE id = (SELECT product_id FROM product_variants WHERE id = $1)', [id])).rows)
          .toEqual([{ name: 'T-Shirt', stock_quantity: 4 }]);
      });

      it('says so for a plain product whose SKU the merchant owns', async () => {
        const sku = `Mine-${randomUUID()}`;
        const id = await product({ sku });
        await feed(record('own-1', sku));
        await db.query(`UPDATE products SET field_locks = ARRAY['sku'] WHERE id = $1`, [id]);
        expect((await feed(record('own-1', `T-${sku}`))).warnings).toEqual([expect.stringContaining(`${sku} here is T-${sku}`)]);
      });

      it('keeps the first of two records sharing a variant SKU, on every pass', async () => {
        const { pick } = await shirt([1, 1, 1, 1]);
        const { id, sku } = pick('L / White');
        for (let pass = 0; pass < 2; pass += 1) {
          expect((await feed(record('twin-1', sku), record('twin-2', sku))).warnings).toEqual([expect.stringContaining(sku)]);
          expect(await linkOf(id)).toBe('twin-1');
        }
      });

      it('names the product a sync already made for a size, and links once that is deleted', async () => {
        const { productId, saved, pick } = await shirt([1, 1, 1, 1]);
        const sku = `Size-${randomUUID()}`;
        expect(await feed(record('early-1', sku))).toMatchObject({ added: 1 });
        const next = resend(saved);
        next.variants[1].sku = sku.toUpperCase();
        await expect(saveProductVariants(storeId, productId, next, null))
          .rejects.toMatchObject({ code: 'SKU_TAKEN', message: expect.stringContaining(`${sku} (From ShipStation)`) });

        await db.query('DELETE FROM products WHERE store_id = $1 AND sku = $2', [storeId, sku]);
        await saveProductVariants(storeId, productId, next, null);
        expect(await feed(record('early-1', sku))).toMatchObject({ added: 0, updated: 1, warnings: [] });
        expect(await linkOf(pick(saved.variants[1].title).id)).toBe('early-1');
      });

      it('hands every warning to whoever pressed Sync, and still counts as a success', async () => {
        const { pick } = await shirt([1, 1, 1, 1]);
        const { sku } = pick('L / Black');
        const quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const result = await runManualSync(storeId, {
          operations: ['products', 'inventory'],
          network: shipStation({ '/v2/products': { products: [record('m-1', sku), record('m-2', sku)] }, '/v2/inventory': { inventory: [] } }).network
        });
        quiet.mockRestore();
        expect(result.success).toBe(true);
        expect(collectWarnings(result)).toEqual([expect.stringContaining(sku)]);
      });
    });
  });

  it('does all of it for a normal store too', async () => {
    const { productId, pick } = await shirt([1, 0, 0, 0], { store: normalStoreId });
    const items = [{ product_id: productId, variant_id: pick('L / Black').id, quantity: 1 }];
    const [first, second] = await Promise.all([
      checkout(items, { storeId: normalStoreId }), checkout(items, { storeId: normalStoreId })]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const order = await pay((first.status === 200 ? first : second).body.data.sessionId);
    expect(order.holdReason).toBeNull();
    expect((await readOrder(order.orderId)).lines).toMatchObject([{ variant_id: pick('L / Black').id, variant_title: 'L / Black' }]);
    expect(await onHand(pick('L / Black').id)).toBe(0);
    expect(await holdStock({ storeId: normalStoreId, holdId: randomUUID(), sessionExpiresAtSeconds: Date.now() / 1000 + 3600,
      items: [{ productId, variantId: pick('L / Black').id, sku: '', name: 'T-Shirt', unitPriceCents: 0, quantity: 1,
        lineTotalCents: 0, imageUrl: null, categoryId: null, requiresShipping: true }] })).toMatchObject([{ reason: 'out_of_stock' }]);
  });
});
