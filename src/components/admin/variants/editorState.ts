/**
 * The variant editor's state, with no React and no network.
 *
 * Rows point at option values by a local key, never by their text. That is what makes a rename or a
 * reorder unable to lose a variant: the text changes, the row's identity and saved `id` do not.
 *
 * Nothing here invents stock. A generated row starts at zero units, and a stock change is only sent
 * for a row whose number differs from the one that was loaded.
 *
 * Money is integer cents.
 */

import type { SaveVariantsBody } from '@/lib/catalog/variant-schema';
import { MAX_OPTIONS, MAX_VARIANTS, variantTitle } from '@/lib/catalog/variants';
import type { ProductVariants } from '@/lib/catalog/variants.db';

/** A weight unit the save accepts. */
export type WeightUnit = 'lb' | 'oz' | 'kg' | 'g';

/** One choice on a draft option. */
export interface DraftValue {
  key: string;
  id?: string;
  value: string;
  swatch: string | null;
}

/** One option being edited. */
export interface DraftOption {
  key: string;
  id?: string;
  name: string;
  values: DraftValue[];
}

/** The fields of a variant a merchant can type into or bulk edit. */
export interface RowFields {
  sku: string;
  barcode: string;
  priceCents: number;
  salePriceCents: number | null;
  costCents: number | null;
  weight: number | null;
  weightUnit: WeightUnit;
  requiresShipping: boolean;
  trackInventory: boolean;
  allowBackorder: boolean;
  imageMediaId: string | null;
  isActive: boolean;
  /** This variant's own supplier page. Empty uses the product's. */
  sourcingUrl: string;
  /** Units as typed. Equal to `onHand` until the merchant changes it. */
  stock: number;
}

/** One variant being edited. */
export interface DraftRow extends RowFields {
  key: string;
  /** Absent for a variant that has not been saved. */
  id?: string;
  /** One value key per option, in option order. */
  choices: string[];
  /** Units when loaded; 0 for a new row. */
  onHand: number;
}

/** Everything the editor holds. */
export interface EditorState {
  version: string;
  options: DraftOption[];
  rows: DraftRow[];
  /** Saved rows the merchant removed, so that putting the combination back keeps its id and stock. */
  removed: DraftRow[];
  nextKey: number;
  /** Why the last change was refused, or null. */
  problem: string | null;
}

/** A change to the editor. */
export type EditorAction =
  | { type: 'load'; data: ProductVariants }
  | { type: 'addOption'; name: string; values: string[] }
  | { type: 'renameOption'; option: string; name: string }
  | { type: 'moveOption'; option: string; by: -1 | 1 }
  | { type: 'removeOption'; option: string }
  | { type: 'addValues'; option: string; values: string[] }
  | { type: 'renameValue'; option: string; value: string; text: string }
  | { type: 'setSwatch'; option: string; value: string; swatch: string | null }
  | { type: 'moveValue'; option: string; value: string; by: -1 | 1 }
  | { type: 'removeValue'; option: string; value: string }
  | { type: 'patchRows'; rows: readonly string[]; patch: Partial<RowFields> }
  | { type: 'removeRows'; rows: readonly string[] }
  | { type: 'addMissing' };

const LIMIT = MAX_VARIANTS.toLocaleString('en-US');

const UNIT_ALIASES: Record<string, WeightUnit> = {
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  kg: 'kg', kgs: 'kg', kilogram: 'kg', kilograms: 'kg',
  g: 'g', gram: 'g', grams: 'g',
};

/**
 * Read a stored weight unit, which older products hold as free text.
 *
 * @param unit - The stored text.
 * @returns A unit the save accepts; pounds when the text is not recognised.
 */
export function toWeightUnit(unit: string): WeightUnit {
  return UNIT_ALIASES[unit.trim().toLowerCase()] ?? 'lb';
}

/**
 * Turn typed text such as `S, M, L` into values, without blanks or repeats.
 *
 * @param text - Comma or newline separated values.
 * @returns The values in the order typed.
 */
export function parseValues(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(/[,\n]/)
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.toLowerCase();
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * Make a SKU part out of a value.
 *
 * @param value - An option value.
 * @returns Upper case letters and digits joined by hyphens.
 */
function skuPart(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .toUpperCase() || 'X'
  );
}

/**
 * Suggest a SKU no other row has.
 *
 * @param base - The SKU the product's variants grow from.
 * @param values - The combination's values.
 * @param taken - Lower-cased SKUs already used. The suggestion is added to it.
 * @returns For example `TEE-BLACK-XL`, numbered when that is taken.
 */
export function suggestSku(base: string, values: readonly string[], taken: Set<string>): string {
  const stem = [base.trim(), ...values.map(skuPart)].filter(Boolean).join('-').slice(0, 240);
  let sku = stem || 'SKU';
  for (let n = 2; taken.has(sku.toLowerCase()); n += 1) sku = `${stem}-${n}`;
  taken.add(sku.toLowerCase());
  return sku;
}

/**
 * The part of the first row's SKU that is not its own values, so suggestions do not stack them.
 *
 * @param state - The editor.
 * @returns The stem, such as `TEE` for a first row of `TEE-S-BLACK`.
 */
function baseSku(state: EditorState): string {
  const first = state.rows[0];
  if (!first) return '';
  let sku = first.sku.trim();
  const labels = rowValues(state.options, first);
  for (let at = labels.length - 1; at >= 0; at -= 1) {
    const suffix = `-${skuPart(labels[at])}`;
    if (sku.toUpperCase().endsWith(suffix)) sku = sku.slice(0, -suffix.length);
  }
  return sku;
}

/**
 * The text of a row's choices.
 *
 * @param options - The options.
 * @param row - The row.
 * @returns One value per option, in option order.
 */
export function rowValues(options: readonly DraftOption[], row: Pick<DraftRow, 'choices'>): string[] {
  return options.map(
    (option, at) => option.values.find((value) => value.key === row.choices[at])?.value ?? ''
  );
}

/**
 * Name a row.
 *
 * @param options - The options.
 * @param row - The row.
 * @returns For example `Black / XL`, or `Default` with no options.
 */
export function rowTitle(options: readonly DraftOption[], row: Pick<DraftRow, 'choices'>): string {
  return options.length === 0 ? 'Default' : variantTitle(rowValues(options, row));
}

/**
 * How many combinations of the current values have no row.
 *
 * @param state - The editor.
 * @returns The count.
 */
export function missingCount(state: EditorState): number {
  if (state.options.length === 0) return 0;
  const all = state.options.reduce((total, option) => total * option.values.length, 1);
  return all - state.rows.length;
}

/**
 * Build the editor from what is stored.
 *
 * @param data - The server's answer.
 * @returns A clean state.
 */
export function fromServer(data: ProductVariants): EditorState {
  const options = data.options.map((option) => ({
    key: option.id,
    id: option.id,
    name: option.name,
    values: option.values.map((value) => ({
      key: value.id as string,
      id: value.id,
      value: value.value,
      swatch: value.swatch,
    })),
  }));
  const lookup = options.map((option) => new Map(option.values.map((v) => [v.value, v.key])));
  return {
    version: data.version,
    options,
    removed: [],
    nextKey: 1,
    problem: null,
    rows: data.variants.map((variant) => ({
      key: variant.id,
      id: variant.id,
      choices: lookup.map((values, at) => values.get(variant.options[at]) ?? ''),
      sku: variant.sku,
      barcode: variant.barcode ?? '',
      priceCents: variant.priceCents,
      salePriceCents: variant.salePriceCents,
      costCents: variant.costCents,
      weight: variant.weight,
      weightUnit: toWeightUnit(variant.weightUnit),
      requiresShipping: variant.requiresShipping,
      trackInventory: variant.trackInventory,
      allowBackorder: variant.allowBackorder,
      imageMediaId: variant.imageMediaId,
      isActive: variant.isActive,
      sourcingUrl: variant.sourcingUrl ?? '',
      stock: variant.onHand,
      onHand: variant.onHand,
    })),
  };
}

/**
 * The body to PUT. Variants are in row order, so an issue's index is a row's index.
 *
 * @param state - The editor.
 * @returns The save, with `stock` only on rows whose number changed.
 */
export function toPayload(state: EditorState): SaveVariantsBody {
  return {
    version: state.version,
    options: state.options.map((option) => ({
      ...(option.id ? { id: option.id } : {}),
      name: option.name,
      values: option.values.map((value) => ({
        ...(value.id ? { id: value.id } : {}),
        value: value.value,
        swatch: value.swatch || null,
      })),
    })),
    variants: state.rows.map((row) => ({
      ...(row.id ? { id: row.id } : {}),
      options: rowValues(state.options, row),
      sku: row.sku,
      barcode: row.barcode.trim() || null,
      priceCents: row.priceCents,
      salePriceCents: row.salePriceCents,
      costCents: row.costCents,
      weight: row.weight,
      weightUnit: row.weightUnit,
      requiresShipping: row.requiresShipping,
      trackInventory: row.trackInventory,
      allowBackorder: row.allowBackorder,
      imageMediaId: row.imageMediaId,
      isActive: row.isActive,
      sourcingUrl: row.sourcingUrl.trim() || null,
      ...(row.stock !== row.onHand ? { stock: { from: row.onHand, to: row.stock } } : {}),
    })),
  };
}

/**
 * Put rows in the order a merchant lists them: first option slowest.
 *
 * @param options - The options.
 * @param rows - The rows.
 * @returns A sorted copy.
 */
function sortRows(options: readonly DraftOption[], rows: readonly DraftRow[]): DraftRow[] {
  const ranks = options.map((option) => new Map(option.values.map((v, at) => [v.key, at])));
  return [...rows].sort((a, b) => {
    for (let at = 0; at < ranks.length; at += 1) {
      const difference = (ranks[at].get(a.choices[at]) ?? 0) - (ranks[at].get(b.choices[at]) ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  });
}

/**
 * Make rows for new combinations, pre-filled from the first variant and holding no stock.
 *
 * A combination that was removed earlier in this edit gets its saved row back instead.
 *
 * @param state - The editor, whose options already include every value named.
 * @param combinations - Value keys per new row.
 * @returns The new rows, the next free key and what is left of the removed pool.
 */
function makeRows(
  state: EditorState,
  combinations: string[][]
): Pick<EditorState, 'rows' | 'nextKey' | 'removed'> {
  const template = state.rows[0];
  const base = baseSku(state);
  const taken = new Set([...state.rows, ...state.removed].map((row) => row.sku.toLowerCase()));
  const pool = new Map(state.removed.map((row) => [row.choices.join('|'), row]));
  let nextKey = state.nextKey;
  const rows = combinations.map((choices): DraftRow => {
    const restored = pool.get(choices.join('|'));
    if (restored) {
      pool.delete(choices.join('|'));
      return restored;
    }
    nextKey += 1;
    return {
      key: `new-${nextKey}`,
      choices,
      sku: suggestSku(base, rowValues(state.options, { choices }), taken),
      barcode: '',
      priceCents: template.priceCents,
      salePriceCents: template.salePriceCents,
      costCents: template.costCents,
      weight: template.weight,
      weightUnit: template.weightUnit,
      requiresShipping: template.requiresShipping,
      trackInventory: template.trackInventory,
      allowBackorder: template.allowBackorder,
      imageMediaId: template.imageMediaId,
      isActive: template.isActive,
      // Not copied: another size may be another listing, and the product's link covers the rest.
      sourcingUrl: '',
      stock: 0,
      onHand: 0,
    };
  });
  return { rows, nextKey, removed: [...pool.values()] };
}

/**
 * Refuse a change, saying why.
 *
 * @param state - The editor, otherwise unchanged.
 * @param problem - The reason.
 * @returns The state with the reason.
 */
const refuse = (state: EditorState, problem: string): EditorState => ({ ...state, problem });

/**
 * Add an option. Existing variants take its first value; its other values make new ones.
 *
 * @param state - The editor.
 * @param name - The option's name.
 * @param values - Its values.
 * @returns The new state.
 */
function addOption(state: EditorState, name: string, values: string[]): EditorState {
  const trimmed = name.trim();
  const labels = parseValues(values.join('\n'));
  if (state.options.length >= MAX_OPTIONS) {
    return refuse(state, `A product can have at most ${MAX_OPTIONS} options.`);
  }
  if (!trimmed) return refuse(state, 'Give the option a name.');
  if (labels.length === 0) return refuse(state, 'Give the option at least one value.');
  if (state.options.some((option) => option.name.trim().toLowerCase() === trimmed.toLowerCase())) {
    return refuse(state, `There is already an option called ${trimmed}.`);
  }
  if (state.rows.length * labels.length > MAX_VARIANTS) {
    return refuse(state, `That would make more than ${LIMIT} variants.`);
  }

  let nextKey = state.nextKey;
  const key = (): string => `new-${(nextKey += 1)}`;
  const option: DraftOption = {
    key: key(),
    name: trimmed,
    values: labels.map((value) => ({ key: key(), value, swatch: null })),
  };
  const existing = state.rows.map((row) => ({
    ...row,
    choices: [...row.choices, option.values[0].key],
  }));
  const next: EditorState = {
    ...state,
    nextKey,
    removed: [],
    options: [...state.options, option],
    rows: existing,
  };
  const made = makeRows(
    next,
    existing.flatMap((row) =>
      option.values.slice(1).map((value) => [...row.choices.slice(0, -1), value.key])
    )
  );
  return { ...next, ...made, rows: sortRows(next.options, [...existing, ...made.rows]) };
}

/**
 * Add values to an option, making a variant of each for every combination of the other options.
 *
 * @param state - The editor.
 * @param optionKey - The option.
 * @param values - Values typed.
 * @returns The new state.
 */
function addValues(state: EditorState, optionKey: string, values: string[]): EditorState {
  const at = state.options.findIndex((option) => option.key === optionKey);
  if (at < 0) return state;
  const have = new Set(state.options[at].values.map((v) => v.value.trim().toLowerCase()));
  const labels = parseValues(values.join('\n')).filter((v) => !have.has(v.toLowerCase()));
  if (labels.length === 0) return refuse(state, 'Type a value this option does not have yet.');

  const others = new Map<string, string[]>();
  for (const row of state.rows) {
    const rest = row.choices.filter((_, index) => index !== at);
    others.set(rest.join('|'), row.choices);
  }
  if (state.rows.length + others.size * labels.length > MAX_VARIANTS) {
    return refuse(state, `That would make more than ${LIMIT} variants.`);
  }

  let nextKey = state.nextKey;
  const added = labels.map((value) => ({ key: `new-${(nextKey += 1)}`, value, swatch: null }));
  const options = state.options.map((option, index) =>
    index === at ? { ...option, values: [...option.values, ...added] } : option
  );
  const next: EditorState = { ...state, options, nextKey };
  const made = makeRows(
    next,
    [...others.values()].flatMap((choices) =>
      added.map((value) => choices.map((choice, index) => (index === at ? value.key : choice)))
    )
  );
  return { ...next, ...made, rows: sortRows(options, [...state.rows, ...made.rows]) };
}

/**
 * Remove an option. Variants that become the same combination merge into the first saved one.
 *
 * @param state - The editor.
 * @param optionKey - The option.
 * @returns The new state.
 */
function removeOption(state: EditorState, optionKey: string): EditorState {
  const at = state.options.findIndex((option) => option.key === optionKey);
  if (at < 0) return state;
  const options = state.options.filter((_, index) => index !== at);
  const kept = new Map<string, DraftRow>();
  for (const row of state.rows) {
    const choices = row.choices.filter((_, index) => index !== at);
    const key = choices.join('|');
    const current = kept.get(key);
    if (!current || (!current.id && row.id)) kept.set(key, { ...row, choices });
  }
  return { ...state, options, removed: [], rows: sortRows(options, [...kept.values()]) };
}

/**
 * Swap an item with its neighbour.
 *
 * @param list - The list.
 * @param from - The item's index.
 * @param by - -1 for earlier, 1 for later.
 * @returns A reordered copy, or the list itself when the move is off the end.
 */
function move<T>(list: T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const copy = [...list];
  [copy[from], copy[to]] = [copy[to], copy[from]];
  return copy;
}

/**
 * Change one option in place.
 *
 * @param state - The editor.
 * @param optionKey - The option.
 * @param change - What to do to it.
 * @returns The new state.
 */
function withOption(
  state: EditorState,
  optionKey: string,
  change: (option: DraftOption) => DraftOption
): EditorState {
  return {
    ...state,
    options: state.options.map((option) => (option.key === optionKey ? change(option) : option)),
  };
}

/**
 * Apply an action to a state whose last refusal has been cleared.
 *
 * @param state - The editor.
 * @param action - The change.
 * @returns The new state.
 */
function apply(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'load':
      return fromServer(action.data);
    case 'addOption':
      return addOption(state, action.name, action.values);
    case 'addValues':
      return addValues(state, action.option, action.values);
    case 'removeOption':
      return removeOption(state, action.option);
    case 'renameOption':
      return withOption(state, action.option, (option) => ({ ...option, name: action.name }));
    case 'renameValue':
    case 'setSwatch':
      return withOption(state, action.option, (option) => ({
        ...option,
        values: option.values.map((value) =>
          value.key !== action.value
            ? value
            : action.type === 'renameValue'
              ? { ...value, value: action.text }
              : { ...value, swatch: action.swatch }
        ),
      }));
    case 'moveValue': {
      const next = withOption(state, action.option, (option) => ({
        ...option,
        values: move(option.values, option.values.findIndex((v) => v.key === action.value), action.by),
      }));
      return { ...next, rows: sortRows(next.options, next.rows) };
    }
    case 'moveOption': {
      const from = state.options.findIndex((option) => option.key === action.option);
      const order = move(state.options.map((_, index) => index), from, action.by);
      const options = order.map((index) => state.options[index]);
      const permute = (row: DraftRow): DraftRow => ({
        ...row,
        choices: order.map((index) => row.choices[index]),
      });
      return {
        ...state,
        options,
        rows: sortRows(options, state.rows.map(permute)),
        removed: state.removed.map(permute),
      };
    }
    case 'removeValue': {
      const at = state.options.findIndex((option) => option.key === action.option);
      if (at < 0) return state;
      if (state.options[at].values.length === 1) {
        return refuse(state, 'An option needs at least one value. Remove the option instead.');
      }
      const rows = state.rows.filter((row) => row.choices[at] !== action.value);
      if (rows.length === 0) {
        return refuse(state, 'Every variant uses that value. Add the other combinations first.');
      }
      return {
        ...withOption(state, action.option, (option) => ({
          ...option,
          values: option.values.filter((value) => value.key !== action.value),
        })),
        rows,
        removed: state.removed.filter((row) => row.choices[at] !== action.value),
      };
    }
    case 'patchRows': {
      const targets = new Set(action.rows);
      return {
        ...state,
        rows: state.rows.map((row) => (targets.has(row.key) ? { ...row, ...action.patch } : row)),
      };
    }
    case 'removeRows': {
      const targets = new Set(action.rows);
      const rows = state.rows.filter((row) => !targets.has(row.key));
      if (rows.length === 0) return refuse(state, 'A product needs at least one variant.');
      return {
        ...state,
        rows,
        removed: [...state.removed, ...state.rows.filter((row) => targets.has(row.key) && row.id)],
      };
    }
    case 'addMissing': {
      const all = state.options.reduce((total, option) => total * option.values.length, 1);
      if (state.options.length === 0) return state;
      if (all > MAX_VARIANTS) {
        return refuse(state, `Every combination would make more than ${LIMIT} variants.`);
      }
      const have = new Set(state.rows.map((row) => row.choices.join('|')));
      const combinations = state.options
        .reduce<string[][]>(
          (built, option) =>
            built.flatMap((prefix) => option.values.map((value) => [...prefix, value.key])),
          [[]]
        )
        .filter((choices) => !have.has(choices.join('|')));
      const made = makeRows(state, combinations);
      return { ...state, ...made, rows: sortRows(state.options, [...state.rows, ...made.rows]) };
    }
  }
}

/**
 * The editor's reducer.
 *
 * @param state - The editor.
 * @param action - The change.
 * @returns The new state, with `problem` set when the change was refused.
 */
export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  return apply(state.problem === null ? state : { ...state, problem: null }, action);
}
