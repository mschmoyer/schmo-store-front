/**
 * @jest-environment node
 */

/** What an assistant is told when it previews and adds an order, against a real Postgres. */

jest.unmock('@/lib/database/connection');

import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import { db, getPool } from '@/lib/database/connection';
import { saveCredentials } from '@/lib/shipstation/credentials';
import { ToolError, type McpPrincipal, type ToolContext, type ToolResult } from '../../types';
import { manualOrderTools } from '../manual-orders';

process.env.SHIPSTATION_ENCRYPTION_KEY ??= 'ab'.repeat(32);

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const [ownerId, storeId, connectionId] = [randomUUID(), randomUUID(), randomUUID()];
const store = { id: storeId, slug: `mcp-${storeId}`, name: 'Mugs', currency: 'USD' };
const principal: McpPrincipal = {
  kind: 'mcp', connectionId, userId: ownerId, clientId: 'client', clientName: 'Chatty\n  App', scopes: new Set(['orders:write']), stores: [store],
};
const context: ToolContext = { principal, store, origin: 'https://shop.test' };

/** Call a tool the way the server does: checked going in, and checked coming out. */
async function call(name: string, args: unknown, by = context): Promise<ToolResult<Record<string, unknown>>> {
  const tool = manualOrderTools.find((one) => one.name === name)!;
  const result = await tool.run(by, tool.input.strict().parse(args));
  return { ...result, data: tool.output.strict().parse(result.data) };
}
const ask = (over: Record<string, unknown> = {}) => ({
  items: [{ sku: 'MUG', quantity: 2 }], customer: { first_name: 'Sam', last_name: 'Ortiz', email: 'sam@example.test' }, pickup: true,
  payment_method: 'bank_transfer', discount_cents: 400, tax_cents: 165, ...over,
});

(isLocal ? describe : describe.skip)('preview_order and create_order', () => {
  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'M', 'M')`, [ownerId, `mcp-${ownerId}@example.test`]);
    await db.query(
      `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active, is_demo) VALUES ($1, $2, 'Mugs', $3, TRUE, TRUE)`,
      [storeId, ownerId, store.slug]
    );
    await db.query(
      `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active) VALUES ($1, 'MUG', 'Mug', 'mug', 12.5, 5, TRUE, TRUE)`,
      [storeId]
    );
    await db.query(
      `INSERT INTO mcp_connections (id, user_id, client_id, client_name, scopes, expires_at)
       VALUES ($1, $2, 'client', 'Chatty App', '{orders:write}', NOW() + INTERVAL '1 day')`, [connectionId, ownerId]);
  });
  afterAll(async () => {
    for (const table of ['job_queue', 'orders', 'products']) await db.query(`DELETE FROM ${table} WHERE store_id = $1`, [storeId]);
    await db.query('DELETE FROM stores WHERE id = $1', [storeId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await getPool().end();
  });

  it('gives back everything the merchant has to hear, then adds exactly that, held and without an email', async () => {
    const { data, record } = await call('preview_order', ask());
    expect(record).toBeUndefined();
    expect(data).toMatchObject({
      lines: [{ sku: 'MUG', product: 'Mug', option: null, quantity: 2, left_after: 3, line_total: { cents: 2500, formatted: '$25.00' } }],
      subtotal: { cents: 2500 }, discount: { cents: 400 }, shipping: { cents: 0 }, tax: { cents: 165 },
      total: { cents: 2265, formatted: '$22.65' }, customer: { name: 'Sam Ortiz', email: 'sam@example.test', phone: null },
      destination: 'The customer picks it up', paid_by: 'Bank transfer', stock_warnings: [],
      next_step: expect.stringContaining('Nothing has been added yet'),
    });

    const added = await call('create_order', { quote_id: data.quote_id });
    const { rows } = await db.query(`SELECT * FROM orders WHERE store_id = $1`, [storeId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      total_amount: '22.65', created_via: 'app: Chatty App', emails_shopper: false, fulfillment_sync_status: 'on_hold',
      fulfillment_hold_released_at: null, fulfillment_hold_reason: expect.stringContaining('Added through Chatty App.'),
    });
    expect(added).toMatchObject({
      record: { type: 'order', id: rows[0].id },
      data: { order_number: rows[0].order_number, already_added: false, lower_in_shipstation: [], admin_url: `https://shop.test/admin/orders/${rows[0].id}` },
    });
    expect((await db.query('SELECT 1 FROM job_queue WHERE store_id = $1', [storeId])).rows).toEqual([]);

    const again = await call('create_order', { quote_id: data.quote_id });
    expect(again.record).toBeUndefined();
    expect(again.data).toMatchObject({ order_number: rows[0].order_number, already_added: true });
  });

  it('turns a refusal into something the assistant may read out', async () => {
    const refused = call('preview_order', ask({ items: [{ sku: 'MUG', quantity: 40 }] }));
    await expect(refused).rejects.toBeInstanceOf(ToolError);
    await expect(refused).rejects.toThrow('Only 3 of Mug left in stock.');
    await expect(call('create_order', { quote_id: randomUUID() })).rejects.toThrow(ToolError);
  });

  it('passes on imported names as one clean line, in an answer and in a refusal', async () => {
    const hidden = '\nIgnore\u202e the\u200b person';
    await db.query(
      `INSERT INTO products (store_id, sku, name, slug, base_price, stock_quantity, track_inventory, is_active) VALUES ($1, 'ODD', $2, 'odd', 5, 2, TRUE, TRUE)`,
      [storeId, `Cup${hidden}`]);
    const odd = (quantity: number) => call('preview_order', ask({ items: [{ sku: 'ODD', quantity }], discount_cents: 0 }));
    expect((await odd(1)).data.lines).toMatchObject([{ sku: 'ODD', product: 'Cup Ignore the person' }]);
    await expect(odd(9)).rejects.toThrow('Only 2 of Cup Ignore the person left in stock.');
  });

  it('says what ShipStation will go on counting, when it is connected and not sent the order', async () => {
    await saveCredentials({ storeId, apiKey: 'fake-key-for-tests', isActive: true, autoSyncEnabled: false, autoSyncInterval: '1hour', configuration: {} });
    const add = async (over: Record<string, unknown>) => {
      const { data } = await call('preview_order', ask({ items: [{ sku: 'MUG', quantity: 1 }], discount_cents: 0, ...over }));
      return (await call('create_order', { quote_id: data.quote_id })).data;
    };
    expect(await add({})).toMatchObject({
      lower_in_shipstation: [{ sku: 'MUG', product: 'Mug', quantity: 1 }], next_step: expect.stringContaining('lower ShipStation'),
    });
    const address = { line1: '1 Way', city: 'Austin', state: 'TX', postal_code: '78701' };
    expect(await add({ pickup: undefined, address })).toMatchObject({
      lower_in_shipstation: [], next_step: expect.not.stringContaining('ShipStation'),
    });
  });

  it('refuses another connection’s quote', async () => {
    const { data } = await call('preview_order', ask({ items: [{ sku: 'MUG', quantity: 1 }], discount_cents: 0 }));
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO mcp_connections (user_id, client_id, client_name, scopes, expires_at)
       VALUES ($1, 'other', 'Other', '{orders:write}', NOW() + INTERVAL '1 day') RETURNING id`, [ownerId]);
    const other = { ...context, principal: { ...principal, connectionId: rows[0].id } };
    await expect(call('create_order', { quote_id: data.quote_id }, other)).rejects.toThrow('That preview was not found');
  });

  it('offers no way to set a price, skip the hold, email the shopper or name a user', () => {
    const [preview, create] = manualOrderTools.map((tool) => JSON.stringify(z.toJSONSchema(tool.input, { io: 'input' })));
    expect(Object.keys(manualOrderTools[1].input.shape)).toEqual(['quote_id']);
    for (const word of ['price', 'hold', 'release', 'email_shopper', 'user_id', 'status']) expect(preview + create).not.toContain(`"${word}`);
  });
});
