import { suggestSku } from '@/lib/catalog/suggest-sku';
import { saveVariantsSchema } from '@/lib/catalog/variant-schema';
import type { AdminVariant, ProductVariants } from '@/lib/catalog/variants.db';

import {
  editorReducer,
  fromServer,
  missingCount,
  parseValues,
  rowTitle,
  toPayload,
  toWeightUnit,
  type EditorAction,
  type EditorState,
} from '../editorState';
import { sortIssues, takenSkuIssues } from '../issues';

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const variant = (over: Partial<AdminVariant> = {}): AdminVariant => ({
  id: ID(1), options: [], title: 'Default Title', sku: 'TEE', barcode: '123', priceCents: 1999,
  salePriceCents: null, costCents: 500, weight: 6, weightUnit: 'oz', requiresShipping: true,
  trackInventory: true, allowBackorder: false, imageMediaId: null, imageUrl: null, isActive: true, sourcingUrl: null,
  onHand: 7, available: 7, ...over,
});

const plain = (over: Partial<AdminVariant> = {}): ProductVariants => ({
  version: 'v1', options: [], variants: [variant(over)],
});

const run = (state: EditorState, ...actions: EditorAction[]): EditorState =>
  actions.reduce(editorReducer, state);

const titles = (state: EditorState): string[] => state.rows.map((row) => rowTitle(state.options, row));

const sized = (): EditorState =>
  run(
    fromServer(plain()),
    { type: 'addOption', name: 'Size', values: ['S', 'M'] },
    { type: 'addOption', name: 'Color', values: ['Red', 'Blue'] }
  );

describe('adding options', () => {
  it('turns the only variant into the first combination, keeping id and stock', () => {
    const state = run(fromServer(plain()), { type: 'addOption', name: 'Size', values: ['S', 'M', 'L'] });
    expect(titles(state)).toEqual(['S', 'M', 'L']);
    expect(state.rows[0]).toMatchObject({ id: ID(1), sku: 'TEE', onHand: 7, stock: 7, barcode: '123' });
    for (const row of state.rows.slice(1)) {
      expect(row).toMatchObject({ onHand: 0, stock: 0, priceCents: 1999, costCents: 500, barcode: '' });
      expect(row.id).toBeUndefined();
    }
    expect(state.rows.map((row) => row.sku)).toEqual(['TEE', 'TEE-M', 'TEE-L']);
  });

  it('gives existing variants the first value of a second option', () => {
    const state = sized();
    expect(titles(state)).toEqual(['S / Red', 'S / Blue', 'M / Red', 'M / Blue']);
    expect(state.rows[0].id).toBe(ID(1));
    expect(new Set(state.rows.map((row) => row.sku.toLowerCase())).size).toBe(4);
  });

  it('sends no stock for untouched rows and a valid body', () => {
    const body = toPayload(sized());
    expect(body.variants.every((v) => v.stock === undefined)).toBe(true);
    expect(body.variants[0]).toMatchObject({ id: ID(1), options: ['S', 'Red'] });
    expect(saveVariantsSchema.safeParse(body).success).toBe(true);
  });

  it('sends a stock change as from and to', () => {
    const state = sized();
    const next = run(state, { type: 'patchRows', rows: [state.rows[0].key, state.rows[1].key], patch: { stock: 9 } });
    const body = toPayload(next);
    expect(body.variants[0].stock).toEqual({ from: 7, to: 9 });
    expect(body.variants[1].stock).toEqual({ from: 0, to: 9 });
    expect(body.variants[2].stock).toBeUndefined();
  });

  it('refuses a fourth option, a repeated name, no values and too many variants', () => {
    const three = run(sized(), { type: 'addOption', name: 'Fit', values: ['Slim'] });
    expect(run(three, { type: 'addOption', name: 'X', values: ['1'] }).problem).toMatch(/at most 3/);
    expect(run(sized(), { type: 'addOption', name: 'size', values: ['1'] }).problem).toMatch(/already/);
    expect(run(sized(), { type: 'addOption', name: 'Fit', values: [] }).problem).toMatch(/at least one/);
    const many = Array.from({ length: 600 }, (_, i) => `v${i}`);
    const refused = run(sized(), { type: 'addOption', name: 'Fit', values: many });
    expect(refused.problem).toMatch(/2,048/);
    expect(refused.rows).toHaveLength(4);
  });
});

describe('editing options', () => {
  it('keeps ids and data through rename and reorder', () => {
    const saved: ProductVariants = {
      version: 'v2',
      options: [
        { id: ID(10), name: 'Size', values: [
          { id: ID(11), value: 'S', swatch: null }, { id: ID(12), value: 'M', swatch: null }] },
        { id: ID(20), name: 'Color', values: [{ id: ID(21), value: 'Red', swatch: '#f00' }] },
      ],
      variants: [
        variant({ id: ID(1), options: ['S', 'Red'], sku: 'A' }),
        variant({ id: ID(2), options: ['M', 'Red'], sku: 'B', onHand: 3 }),
      ],
    };
    const state = fromServer(saved);
    const [size, color] = state.options;
    const next = run(
      state,
      { type: 'renameValue', option: size.key, value: size.values[1].key, text: 'Medium' },
      { type: 'moveValue', option: size.key, value: size.values[1].key, by: -1 },
      { type: 'moveOption', option: color.key, by: -1 },
      { type: 'renameOption', option: size.key, name: 'Fit' }
    );
    const body = toPayload(next);
    expect(body.options.map((o) => [o.id, o.name])).toEqual([[ID(20), 'Color'], [ID(10), 'Fit']]);
    expect(body.options[1].values.map((v) => v.id)).toEqual([ID(12), ID(11)]);
    expect(body.variants.map((v) => [v.id, v.options, v.sku])).toEqual([
      [ID(2), ['Red', 'Medium'], 'B'],
      [ID(1), ['Red', 'S'], 'A'],
    ]);
  });

  it('adds a new value across the other options, pre-filled with no stock', () => {
    const state = sized();
    const next = run(state, { type: 'addValues', option: state.options[0].key, values: ['L', 's'] });
    expect(titles(next)).toEqual(['S / Red', 'S / Blue', 'M / Red', 'M / Blue', 'L / Red', 'L / Blue']);
    expect(next.rows[4]).toMatchObject({ stock: 0, onHand: 0, priceCents: 1999, sku: 'TEE-L-RED' });
  });

  it('does not bring back removed combinations when a value is added', () => {
    const state = sized();
    const fewer = run(state, { type: 'removeRows', rows: [state.rows[1].key] });
    const next = run(fewer, { type: 'addValues', option: state.options[0].key, values: ['L'] });
    expect(titles(next)).toEqual(['S / Red', 'M / Red', 'M / Blue', 'L / Red', 'L / Blue']);
    expect(missingCount(next)).toBe(1);
  });

  it('removes a value with its variants, but never the last value or last variant', () => {
    const state = sized();
    const [size] = state.options;
    const next = run(state, { type: 'removeValue', option: size.key, value: size.values[1].key });
    expect(titles(next)).toEqual(['S / Red', 'S / Blue']);
    const last = run(next, { type: 'removeValue', option: size.key, value: size.values[0].key });
    expect(last.problem).toMatch(/at least one value/);
  });

  it('merges combinations when an option is removed, keeping the saved row', () => {
    const state = sized();
    const next = run(state, { type: 'removeOption', option: state.options[0].key });
    expect(titles(next)).toEqual(['Red', 'Blue']);
    expect(next.rows[0].id).toBe(ID(1));
    const none = run(next, { type: 'removeOption', option: next.options[0].key });
    expect(toPayload(none).options).toEqual([]);
    expect(toPayload(none).variants).toHaveLength(1);
    expect(toPayload(none).variants[0]).toMatchObject({ id: ID(1), options: [] });
  });

  it('restores a removed saved combination with its id and stock', () => {
    const state = sized();
    const removed = run(state, { type: 'removeRows', rows: [state.rows[0].key] });
    expect(missingCount(removed)).toBe(1);
    const back = run(removed, { type: 'addMissing' });
    expect(back.rows[0]).toMatchObject({ id: ID(1), onHand: 7, sku: 'TEE' });
    expect(back.removed).toEqual([]);
  });

  it('will not remove every row', () => {
    const state = sized();
    const next = run(state, { type: 'removeRows', rows: state.rows.map((row) => row.key) });
    expect(next.problem).toMatch(/at least one variant/);
    expect(next.rows).toHaveLength(4);
  });

  it('handles 2,048 variants', () => {
    const many = Array.from({ length: 2048 }, (_, i) => `v${i}`);
    const state = run(fromServer(plain()), { type: 'addOption', name: 'N', values: many });
    expect(state.rows).toHaveLength(2048);
    expect(new Set(state.rows.map((row) => row.sku)).size).toBe(2048);
  });
});

describe('helpers', () => {
  it('reads values, SKUs and units', () => {
    expect(parseValues(' S, M,,s\nL ')).toEqual(['S', 'M', 'L']);
    const taken = new Set(['tee-creme-brulee']);
    expect(suggestSku('tee', ['Crème brûlée'], taken)).toBe('tee-CREME-BRULEE-2');
    expect(toWeightUnit('Ounces')).toBe('oz');
    expect(toWeightUnit('stone')).toBe('lb');
  });

  it('points issues and taken SKUs at rows', () => {
    const state = sized();
    const sorted = sortIssues(
      [
        { path: ['variants', 2, 'sku'], message: 'used twice' },
        { path: ['options', 0, 'values', 1], message: 'listed twice' },
      ],
      state.rows,
      state.options
    );
    expect(sorted.rows.get(state.rows[2].key)).toEqual([{ field: 'sku', message: 'used twice' }]);
    expect(sorted.general).toEqual(['Size: listed twice']);
    const taken = takenSkuIssues('Already used by another product: TEE-S-BLUE (Other).', state.rows);
    expect([...taken.keys()]).toEqual([state.rows[1].key]);
  });
});
