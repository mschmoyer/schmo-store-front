/**
 * @jest-environment node
 */

/** Rules every tool has to keep, checked on the registry so that a new one cannot miss them. */

import * as z from 'zod';
import { moneySchema } from '../format';
import { TOOLS } from '../registry';
import { MCP_SCOPES } from '../scopes';

/** Names people's skills and saved chats refer to. Add to it; never rename or remove one. */
const PERMANENT = [
  'get_store_overview',
  'get_sales_report',
  'get_visitor_report',
  'list_new_orders',
  'mark_orders_reviewed',
  'list_orders',
  'get_order',
  'preview_order',
  'create_order',
  'search_products',
  'create_product',
  'get_sync_status',
  'start_sync',
];

/** Tools that change something with a permission that only reads. Each one is a decision, so each is named. */
const WRITERS_ON_A_READ_SCOPE = ['mark_orders_reviewed'];

/** Numbers that sound like money and count something else. */
const COUNTS = ['list_new_orders.total', 'list_orders.total'];

type Json = Record<string, unknown>;

/** Every property in a JSON Schema, with the path to it. */
function* properties(schema: unknown, path: string): Generator<[string, Json]> {
  if (Array.isArray(schema)) {
    for (const part of schema) yield* properties(part, path);
  } else if (typeof schema === 'object' && schema !== null) {
    for (const [key, value] of Object.entries(schema as Json)) {
      if (key === 'properties') {
        for (const [name, property] of Object.entries(value as Record<string, Json>)) {
          yield [`${path}.${name}`, property];
          yield* properties(property, `${path}.${name}`);
        }
      } else {
        yield* properties(value, path);
      }
    }
  }
}

const isNumber = (schema: Json): boolean =>
  [schema, ...((schema.anyOf as Json[] | undefined) ?? [])].some(({ type }) => type === 'number' || type === 'integer');

it('has every tool that was ever published, each name once', () => {
  const names = TOOLS.map(({ name }) => name);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toEqual(expect.arrayContaining(PERMANENT));
});

it('knows which tools change something with a permission that only reads', () => {
  const writers = TOOLS.filter((tool) => tool.writes && !MCP_SCOPES[tool.scope].writes).map(({ name }) => name);
  expect(writers).toEqual(WRITERS_ON_A_READ_SCOPE);
});

describe.each(TOOLS.map((tool) => [tool.name, tool] as const))('%s', (name, tool) => {
  const input = z.toJSONSchema(tool.input, { io: 'input' });
  const output = z.toJSONSchema(tool.output, { io: 'output' });

  it('has a name every client accepts', () => {
    expect(name).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(name.length).toBeLessThanOrEqual(64);
  });

  it('admits to writing when its permission is one that writes', () => {
    if (MCP_SCOPES[tool.scope].writes) expect(tool.writes).toBe(true);
  });

  it('is described, in no more than clients will read', () => {
    expect(tool.title.length).toBeGreaterThan(3);
    expect(tool.title.length).toBeLessThanOrEqual(40);
    expect(tool.example.length).toBeGreaterThan(5);
    expect(tool.description.length).toBeGreaterThan(80);
    expect(tool.description.length).toBeLessThanOrEqual(1024);
  });

  it('never mentions what RebelShops costs, which OpenAI forbids', () => {
    const words = JSON.stringify([tool.title, tool.description, tool.example, input, output]);
    expect(words).not.toMatch(/\b(pricing|upgrad\w*|subscri\w*|billing|premium|free trial|plans?)\b/i);
  });

  it('leaves the store to the server', () => {
    expect(Object.keys(tool.input.shape)).not.toContain('store');
    expect(Object.keys(tool.output.shape)).not.toContain('store');
  });

  it('gives every amount as cents and as text', () => {
    const amount = JSON.stringify(z.toJSONSchema(moneySchema).properties);
    for (const [path, schema] of properties(output, name)) {
      const field = path.slice(path.lastIndexOf('.') + 1);
      if (field === 'cents') {
        const parent = [...properties(output, name)].find(([other]) => other === path.slice(0, -'.cents'.length));
        expect(JSON.stringify(parent?.[1])).toContain(amount);
      } else if (/price|amount|total|revenue|profit|cost|tax|discount|refund|spent|sales|value/.test(field) && !COUNTS.includes(path)) {
        expect({ path, isABareNumber: isNumber(schema) }).toEqual({ path, isABareNumber: false });
      }
    }
  });
});
