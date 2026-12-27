/**
 * @jest-environment node
 */

/** Things a merchant's own requests could do to their records by arriving together, or twice. */

import { POST as createCoupon } from '../coupons/route';
import { PUT as editCoupon } from '../coupons/[id]/route';
import { randomUUID } from 'node:crypto';
import { newMerchant, prepareSessions, removeMerchants, requestAs, type TestMerchant } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { POST as createStore } from '@/app/api/onboarding/store/route';
import { DELETE, GET, PATCH, PUT } from '../purchase-orders/[id]/route';
import { POST as receive } from '../purchase-orders/[id]/receive/route';

interface Order {
  id: string;
  line: string;
  productId: string;
  params: { params: Promise<{ id: string }> };
}

/** An order for ten of one product. */
async function order({ storeId }: TestMerchant): Promise<Order> {
  const tag = randomUUID().slice(0, 8);
  const product = await db.query<{ id: string; variant: string }>(
    `WITH p AS (INSERT INTO products (store_id, sku, name, slug, base_price) VALUES ($1, $2::text, 'Thing', lower($2::text), 10) RETURNING id)
     SELECT id FROM p`,
    [storeId, `PO-${tag}`]
  );
  const po = await db.query<{ id: string }>(
    `INSERT INTO purchase_orders (store_id, po_number, supplier_name, status) VALUES ($1, $2, 'Acme', 'approved') RETURNING id`,
    [storeId, tag]
  );
  const line = await db.query<{ id: string }>(
    `INSERT INTO purchase_order_items (purchase_order_id, product_id, variant_id, product_sku, product_name, quantity, unit_cost, total_cost)
     SELECT $1, $2, v.id, v.sku, 'Thing', 10, 2, 20 FROM product_variants v WHERE v.product_id = $2 RETURNING id`,
    [po.rows[0].id, product.rows[0].id]
  );
  const id = po.rows[0].id;
  return { id, line: line.rows[0].id, productId: product.rows[0].id, params: { params: Promise.resolve({ id }) } };
}

const url = '/api/admin/purchase-orders/x';

/** Receive some of an order through the real route. */
async function take(who: TestMerchant, po: Order, quantity: number, over: Record<string, unknown> = {}) {
  const response = await receive(
    requestAs('POST', url, who.cookie, {
      items: [{ purchase_order_item_id: po.line, quantity_received: quantity }],
      idempotency_key: randomUUID(),
      ...over,
    }),
    po.params
  );
  return { status: response.status, body: await response.json() };
}

/** What the order says arrived, and what the ledger says is on the shelf. */
async function received(po: Order): Promise<{ onOrder: number; onShelf: number }> {
  const { rows } = await db.query<{ onOrder: number; onShelf: number }>(
    `SELECT (SELECT COALESCE(sum(quantity_received), 0)::int FROM purchase_order_items WHERE purchase_order_id = $1) AS "onOrder",
            (SELECT COALESCE(sum(on_hand), 0)::int FROM inventory_levels WHERE product_id = $2) AS "onShelf"`,
    [po.id, po.productId]
  );
  return rows[0];
}

beforeAll(prepareSessions);
beforeEach(() => {
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});
afterAll(async () => {
  await removeMerchants();
  await getPool().end();
});

describe('a purchase order with goods received', () => {
  it('cannot have its lines replaced by an edit that started before the receipt finished', async () => {
    const me = await newMerchant();
    const po = await order(me);

    // Hold the locks a receipt holds, so the edit is certain to overlap it.
    const receipt = await getPool().connect();
    await receipt.query('BEGIN');
    await receipt.query('SELECT 1 FROM purchase_orders WHERE id = $1 FOR UPDATE', [po.id]);
    await receipt.query('UPDATE purchase_order_items SET quantity_received = 10 WHERE id = $1', [po.line]);
    await receipt.query(
      'INSERT INTO purchase_order_receiving (purchase_order_id, purchase_order_item_id, quantity_received) VALUES ($1, $2, 10)',
      [po.id, po.line]
    );
    const edit = PUT(
      requestAs('PUT', url, me.cookie, { items: [{ product_id: po.productId, quantity: 10, unit_cost: 2 }] }),
      po.params
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    await receipt.query('COMMIT');
    receipt.release();

    expect((await edit).status).toBe(409);
    expect((await received(po)).onOrder).toBe(10);
  });

  it('cannot be deleted, part received or reopened first', async () => {
    const me = await newMerchant();
    const partly = await order(me);
    expect((await take(me, partly, 4)).status).toBe(200);
    expect((await DELETE(requestAs('DELETE', url, me.cookie), partly.params)).status).toBe(409);

    const fully = await order(me);
    await take(me, fully, 10);
    await PATCH(requestAs('PATCH', url, me.cookie, { status: 'pending' }), fully.params);
    expect((await DELETE(requestAs('DELETE', url, me.cookie), fully.params)).status).toBe(409);
    expect(await received(fully)).toEqual({ onOrder: 10, onShelf: 10 });
  });

  it('can still be deleted when nothing has arrived', async () => {
    const me = await newMerchant();
    const po = await order(me);
    expect((await DELETE(requestAs('DELETE', url, me.cookie), po.params)).status).toBe(200);
  });

  it('keeps a history of who changed its status', async () => {
    const me = await newMerchant();
    const po = await order(me);
    await PATCH(requestAs('PATCH', url, me.cookie, { status: 'cancelled' }), po.params);
    const { rows } = await db.query(
      'SELECT old_status, new_status, changed_by FROM purchase_order_status_history WHERE purchase_order_id = $1',
      [po.id]
    );
    expect(rows).toEqual([{ old_status: 'approved', new_status: 'cancelled', changed_by: me.userId }]);
  });
});

describe('receiving a delivery', () => {
  it('does not claim a delivery was recorded when none was', async () => {
    const me = await newMerchant();
    const po = await order(me);
    const line = { purchase_order_item_id: po.line, quantity_received: 2 };
    const answer = await take(me, po, 2, { items: [line, line] });
    expect(answer.status).toBe(400);
    expect(await received(po)).toEqual({ onOrder: 0, onShelf: 0 });
  });

  it('answers a repeat as already recorded, even when both arrive at once', async () => {
    const me = await newMerchant();
    const po = await order(me);
    const key = randomUUID();
    const answers = await Promise.all([1, 2, 3].map(() => take(me, po, 5, { idempotency_key: key })));
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect(answers.filter((answer) => answer.body.replayed)).toHaveLength(2);
    expect(await received(po)).toEqual({ onOrder: 5, onShelf: 5 });
  });

  it.each([-1, 'free'])('refuses a unit cost of %s', async (unit_cost) => {
    const me = await newMerchant();
    const po = await order(me);
    const items = [{ purchase_order_item_id: po.line, quantity_received: 2, unit_cost }];
    expect((await take(me, po, 2, { items })).status).toBe(400);
  });
});

it('creates one store however many times the button is pressed', async () => {
  const me = await newMerchant({ withStore: false });
  const tag = randomUUID().slice(0, 8);
  await Promise.all(
    [1, 2, 3, 4].map((n) =>
      createStore(requestAs('POST', '/api/onboarding/store', me.cookie, { name: `Shop ${n}`, slug: `shop-${tag}-${n}` }))
    )
  );
  const { rows } = await db.query('SELECT 1 FROM stores WHERE owner_id = $1', [me.userId]);
  expect(rows).toHaveLength(1);
});

it('does not quote the database to the browser', async () => {
  const me = await newMerchant();
  const response = await GET(requestAs('GET', url, me.cookie), { params: Promise.resolve({ id: 'x' }) });
  expect(JSON.stringify(await response.json())).not.toMatch(/syntax|uuid/i);
});

describe('coupon values', () => {
  it.each([
    [{ discount_type: 'percentage', discount_value: 150 }],
    [{ discount_type: 'fixed_amount', discount_value: -5 }],
    [{ discount_type: 'percentage', discount_value: 'NaN' }],
    [{ discount_type: 'percentage', discount_value: 10, usage_limit: -1 }],
  ])('refuses %j, and refuses it as an edit', async (values) => {
    const me = await newMerchant();
    const made = await createCoupon(requestAs('POST', '/api/admin/coupons', me.cookie, { code: 'BAD', ...values }));
    expect(made.status).toBe(400);
    const good = await createCoupon(
      requestAs('POST', '/api/admin/coupons', me.cookie, { code: 'GOOD', discount_type: 'percentage', discount_value: 10 }));
    const { id } = (await good.json()).data.coupon;
    const edited = await editCoupon(requestAs('PUT', `/api/admin/coupons/${id}`, me.cookie, values), {
      params: Promise.resolve({ id }),
    });
    expect(edited.status).toBe(400);
  });
});

it('says why an order cannot be marked delivered before anything has arrived', async () => {
  const me = await newMerchant();
  const po = await order(me);
  const response = await PATCH(requestAs('PATCH', `/api/admin/purchase-orders/${po.id}`, me.cookie, { status: 'delivered' }), po.params);
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatch(/Receive the delivery/);
});
