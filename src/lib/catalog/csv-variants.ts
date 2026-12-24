/**
 * Turning the CSV rows of one product into a variant save, with no database.
 *
 * A file is rarely the whole truth: it may list three of forty variants, or carry only SKU and price.
 * So a plan starts from what is stored and changes only what a cell says. A variant with no row is
 * kept as it is, never deleted, and a row that could mean more than one variant is an error rather
 * than a guess. Stock is not read at all, as everywhere else in the import.
 */

import { toCents } from '@/lib/billing/money';
import { ownMediaIds } from '@/lib/media/references';

import { parseCell, reconcilePrices, weightToGrams } from './csv';
import { saveVariantsSchema, type SaveVariantsBody } from './variant-schema';
import { MAX_OPTIONS, combinationKey } from './variants';
import type { AdminVariant, ProductVariants } from './variants.db';

/** One row of the file: its line number, and cells keyed by the column each maps to. */
export interface CsvRecord {
  line: number;
  cells: Record<string, string>;
}

/** A group that cannot be applied. The message names the rows at fault. */
export class CsvGroupError extends Error {}

/** What to save for one product. */
export interface VariantPlan {
  /** The save, or null when the file changes nothing about the variants. */
  body: SaveVariantsBody | null;
  added: number;
  changed: number;
  /** Stored variants no row mentions. They are left alone. */
  untouched: number;
  /** Things the merchant should know that did not stop the import. */
  notes: string[];
}

type Variant = SaveVariantsBody['variants'][number];
type Unit = Variant['weightUnit'];

const UNITS: readonly string[] = ['lb', 'oz', 'kg', 'g'];
const GRAMS_PER_UNIT: Record<Unit, number> = { lb: 453.59237, oz: 453.59237 / 16, kg: 1000, g: 1 };

/** Columns that describe the variant on a row, apart from its option values. */
export const VARIANT_CELLS = [
  'variant_id', 'sku', 'barcode', 'base_price', 'sale_price', 'cost_price', 'track_inventory',
  'allow_backorder', 'variant_visible', 'requires_shipping', 'weight', 'weight_unit', 'variant_image'
] as const;

/**
 * A text cell as it was before the export guarded it against spreadsheet formulas.
 *
 * @param raw - The cell, possibly absent.
 * @returns The trimmed text, or an empty string.
 */
export function textCell(raw: string | undefined): string {
  return (parseCell(raw ?? '', 'text') as string | undefined) ?? '';
}

/**
 * The option values a row gives, by position. Shopify's `Default Title` placeholder is no choice.
 *
 * @param record - One row.
 * @returns Three entries, blank where the row says nothing.
 */
function rowValues(record: CsvRecord): string[] {
  const placeholder =
    textCell(record.cells.option1_value).toLowerCase() === 'default title' &&
    ['', 'title'].includes(textCell(record.cells.option1_name).toLowerCase());
  return Array.from({ length: MAX_OPTIONS }, (_, at) =>
    placeholder ? '' : textCell(record.cells[`option${at + 1}_value`])
  );
}

/**
 * Whether any of these rows describes a choice.
 *
 * @param records - Rows of one handle.
 * @returns True when the file means this product to have options.
 */
export function hasOptionCells(records: readonly CsvRecord[]): boolean {
  return records.some((record) => rowValues(record).some(Boolean));
}

/**
 * Parse one cell, naming the row when it is not what the column expects.
 *
 * @param record - The row.
 * @param column - Which cell.
 * @param type - How to read it.
 * @returns The value, or undefined when blank.
 */
function read(record: CsvRecord, column: string, type: Parameters<typeof parseCell>[1]): unknown {
  try {
    return parseCell(record.cells[column] ?? '', type);
  } catch (error) {
    throw new CsvGroupError(`Row ${record.line}: ${(error as Error).message}`);
  }
}

/**
 * A stored variant as the editor would send it back.
 *
 * @param stored - The variant as read.
 * @returns The same variant in the shape a save takes, with no stock change.
 */
function asSent(stored: AdminVariant): Variant {
  return {
    id: stored.id,
    options: [...stored.options],
    sku: stored.sku,
    barcode: stored.barcode,
    priceCents: stored.priceCents,
    salePriceCents: stored.salePriceCents,
    costCents: stored.costCents,
    weight: stored.weight,
    weightUnit: (UNITS.includes(stored.weightUnit) ? stored.weightUnit : 'lb') as Unit,
    requiresShipping: stored.requiresShipping,
    trackInventory: stored.trackInventory,
    allowBackorder: stored.allowBackorder,
    imageMediaId: stored.imageMediaId,
    isActive: stored.isActive
  };
}

/**
 * Lay a row's cells over a variant. Blank cells leave it as it is.
 *
 * @param variant - What the row starts from.
 * @param record - The row.
 * @param notes - Collects what was ignored.
 * @returns The variant as the row describes it, options apart.
 */
function applyRow(variant: Variant, record: CsvRecord, notes: Set<string>): Variant {
  const next = { ...variant };
  const sku = textCell(record.cells.sku);
  if (sku) next.sku = sku;
  const barcode = textCell(record.cells.barcode);
  if (barcode) next.barcode = barcode;

  const prices = reconcilePrices(
    read(record, 'base_price', 'number') as number | undefined,
    read(record, 'sale_price', 'number') as number | undefined
  );
  if (prices.base_price !== undefined) next.priceCents = toCents(prices.base_price);
  if (prices.sale_price !== undefined) {
    next.salePriceCents = prices.sale_price === null ? null : toCents(prices.sale_price);
  }
  const cost = read(record, 'cost_price', 'number') as number | undefined;
  if (cost !== undefined) next.costCents = toCents(cost);

  const flags = [
    ['requires_shipping', 'requiresShipping'],
    ['track_inventory', 'trackInventory'],
    ['allow_backorder', 'allowBackorder'],
    ['variant_visible', 'isActive']
  ] as const;
  for (const [column, field] of flags) {
    const value = read(record, column, 'boolean') as boolean | undefined;
    if (value !== undefined) next[field] = value;
  }

  applyWeight(next, record);

  const image = textCell(record.cells.variant_image);
  if (image) {
    const [mediaId] = ownMediaIds(image);
    if (mediaId) next.imageMediaId = mediaId;
    else notes.add('Variant images must be uploaded here; links to images elsewhere were not imported.');
  }
  return next;
}

/**
 * Read the weight cells.
 *
 * `Variant Grams` is exported rounded to whole grams, so a figure that rounds to what is stored is the
 * stored weight and is left exactly as it was. Anything else is converted into the variant's unit.
 *
 * @param variant - Changed in place.
 * @param record - The row.
 */
function applyWeight(variant: Variant, record: CsvRecord): void {
  const unitText = textCell(record.cells.weight_unit).toLowerCase();
  if (unitText && !UNITS.includes(unitText)) {
    throw new CsvGroupError(`Row ${record.line}: "${unitText}" is not a weight unit (lb, oz, kg or g)`);
  }
  const unit = (unitText || variant.weightUnit) as Unit;
  const inGrams = record.cells.weight_header === 'grams';
  const amount = read(record, 'weight', 'number') as number | undefined;

  if (amount !== undefined && !inGrams) {
    variant.weight = amount;
  } else if (amount !== undefined) {
    const same = unit === variant.weightUnit && weightToGrams(variant.weight, unit) === Math.round(amount);
    if (!same) variant.weight = Math.round((amount / GRAMS_PER_UNIT[unit]) * 100) / 100;
  }
  variant.weightUnit = unit;
}

/** How the file's option columns line up with the stored options. */
interface Axis {
  name: string;
  /** Index into the stored options, or -1 for a new one. */
  stored: number;
}

/**
 * Decide the options after the import, and their order.
 *
 * @param records - Rows that describe variants.
 * @param current - What is stored.
 * @returns One entry per option.
 */
function planAxes(records: readonly CsvRecord[], current: ProductVariants): Axis[] {
  const names = Array.from({ length: MAX_OPTIONS }, (_, at) => {
    const named = records.find((record) => textCell(record.cells[`option${at + 1}_name`]));
    const name = named ? textCell(named.cells[`option${at + 1}_name`]) : '';
    return name.toLowerCase() === 'title' && !hasOptionCells(records) ? '' : name;
  });
  const used = Math.max(
    0,
    ...names.map((name, at) => (name ? at + 1 : 0)),
    ...records.flatMap((record) => rowValues(record).map((value, at) => (value ? at + 1 : 0)))
  );
  const stored = current.options;

  /* No option names in the file: the values, if any, are in the stored order. */
  if (!names.some(Boolean) && stored.length > 0) {
    if (used > stored.length) throw new CsvGroupError(`Row ${records[0].line}: a new option needs a name`);
    return stored.map((option, at) => ({ name: option.name, stored: at }));
  }
  if (used < stored.length) {
    throw new CsvGroupError(
      `Row ${records[0].line}: the file has ${used} option${used === 1 ? '' : 's'} and this product has ` +
        `${stored.length}. Remove an option in the variant editor, not by import.`
    );
  }

  const taken = new Set<number>();
  const byName = names.slice(0, used).map((name) => {
    const at = stored.findIndex((option) => option.name.toLowerCase() === name.toLowerCase());
    if (at >= 0) taken.add(at);
    return at;
  });
  return byName.map((match, at) => {
    /* A name nothing has, where an unclaimed option sits, is that option renamed. */
    const index = match >= 0 ? match : stored[at] && !taken.has(at) ? at : -1;
    if (index >= 0) taken.add(index);
    const name = names[at] || stored[index]?.name;
    if (!name) throw new CsvGroupError(`Row ${records[0].line}: Option${at + 1} Name is missing`);
    return { name, stored: index };
  });
}

/**
 * Match rows to stored variants: by id, then SKU, then the choices made.
 *
 * @param records - Rows that describe variants.
 * @param current - What is stored.
 * @param axes - The options after the import.
 * @returns The stored variant each matched row is about.
 */
function matchRows(
  records: readonly CsvRecord[],
  current: ProductVariants,
  axes: readonly Axis[]
): Map<CsvRecord, AdminVariant> {
  const matches = new Map<CsvRecord, AdminVariant>();
  const claimed = new Map<string, number>();
  const byId = new Map(current.variants.map((v) => [v.id, v]));
  const bySku = new Map(current.variants.map((v) => [v.sku.toLowerCase(), v]));
  const complete = current.options.length > 0 && axes.every((axis) => axis.stored >= 0);
  const byChoices = new Map(
    complete
      ? current.variants.map((v) => [combinationKey(axes.map((axis) => v.options[axis.stored])), v])
      : []
  );

  const claim = (find: (record: CsvRecord) => AdminVariant | undefined): void => {
    for (const record of records) {
      if (matches.has(record)) continue;
      const found = find(record);
      if (!found) continue;
      const other = claimed.get(found.id);
      if (other !== undefined) {
        throw new CsvGroupError(`Rows ${other} and ${record.line} are both ${found.title} (${found.sku})`);
      }
      claimed.set(found.id, record.line);
      matches.set(record, found);
    }
  };

  claim((record) => byId.get(textCell(record.cells.variant_id).toLowerCase()));
  claim((record) => bySku.get(textCell(record.cells.sku).toLowerCase()));
  claim((record) => {
    const values = rowValues(record);
    if (!complete || axes.some((_, at) => !values[at])) return undefined;
    return byChoices.get(combinationKey(axes.map((_, at) => values[at])));
  });
  return matches;
}

/**
 * The values of each option after the import.
 *
 * A stored value is renamed where every variant using it now says the same new thing, so it keeps its
 * swatch and place. The file's new values follow, and those the file has emptied are dropped.
 *
 * @param current - What is stored.
 * @param axes - The options after the import.
 * @param variants - The variants after the import.
 * @returns The options to save.
 */
function planOptions(
  current: ProductVariants,
  axes: readonly Axis[],
  variants: readonly Variant[]
): SaveVariantsBody['options'] {
  const after = new Map(variants.flatMap((v) => (v.id ? [[v.id, v] as const] : [])));
  return axes.map((axis, at) => {
    const option = axis.stored >= 0 ? current.options[axis.stored] : undefined;
    const before = option?.values ?? [];
    const known = new Set(before.map((entry) => entry.value.toLowerCase()));
    const renamed = new Set<string>();
    const usedBefore = new Set<string>();

    const values: SaveVariantsBody['options'][number]['values'] = before.map((entry) => {
      const users = current.variants.filter((v) => v.options[axis.stored] === entry.value);
      if (users.length === 0) return { ...entry };
      const now = new Set(users.map((user) => after.get(user.id)?.options[at]));
      const [next] = [...now];
      const key = next?.toLowerCase() ?? '';
      const free = key === entry.value.toLowerCase() || (!known.has(key) && !renamed.has(key));
      if (now.size !== 1 || !next || next === entry.value || !free) {
        usedBefore.add(entry.value.toLowerCase());
        return { ...entry };
      }
      renamed.add(key);
      return { ...entry, value: next };
    });

    const listed = new Set(values.map((entry) => entry.value.toLowerCase()));
    for (const variant of variants) {
      const value = variant.options[at];
      if (value && !listed.has(value.toLowerCase())) {
        listed.add(value.toLowerCase());
        values.push({ value, swatch: null });
      }
    }
    const usedNow = new Set(variants.map((variant) => variant.options[at]?.toLowerCase()));
    return {
      ...(option ? { id: option.id } : {}),
      name: axis.name,
      values: values.filter((entry) => {
        const key = entry.value.toLowerCase();
        return usedNow.has(key) || !usedBefore.has(key);
      })
    };
  });
}

/**
 * Plan the variant save for one product.
 *
 * @param records - The rows of one product, in file order.
 * @param current - What is stored now.
 * @param options - `created` for a product made by this import, whose default variant is a
 *   placeholder; `draft` when it will not be on sale, so a variant may arrive without a price;
 *   `skuBase` for rows that name none.
 * @returns What to save and what to report.
 * @throws {CsvGroupError} When any row cannot be applied. Nothing should be written.
 */
export function planVariants(
  records: readonly CsvRecord[],
  current: ProductVariants,
  options: { created: boolean; draft: boolean; skuBase: string }
): VariantPlan {
  const rows = records.filter(
    (record) => rowValues(record).some(Boolean) || VARIANT_CELLS.some((column) => textCell(record.cells[column]))
  );
  if (rows.length === 0) {
    return { body: null, added: 0, changed: 0, untouched: current.variants.length, notes: [] };
  }

  const notes = new Set<string>();
  const axes = planAxes(rows, current);
  if (axes.length === 0) {
    throw new CsvGroupError(
      `Rows ${rows.map((r) => r.line).join(', ')}: several rows share a handle and none has option values`
    );
  }
  const matches = matchRows(rows, current, axes);

  /* A product gaining its first option has one variant, holding whatever stock it has. A row has to
   * claim it, unless it holds nothing: then it may become the first row. */
  if (current.options.length === 0 && matches.size === 0) {
    const [only] = current.variants;
    if (!options.created && only.onHand !== 0) {
      throw new CsvGroupError(
        `Row ${rows[0].line}: this product has ${only.onHand} units as SKU ${only.sku}. ` +
          'Give the row they belong to that SKU.'
      );
    }
    matches.set(rows[0], only);
  }

  const lines = new Map<Variant, number>();
  const planned = new Map<string, Variant>();
  const fresh: Variant[] = [];

  for (const record of rows) {
    const stored = matches.get(record);
    const base: Variant = stored
      ? /* The placeholder of a draft is hidden with it; the variant it becomes is not. */
        { ...asSent(stored), ...(options.created ? { isActive: true } : {}) }
      : {
          options: [], sku: `${options.skuBase}-${record.line}`, barcode: null, priceCents: 0,
          salePriceCents: null, costCents: null, weight: null, weightUnit: 'lb', requiresShipping: true,
          trackInventory: true, allowBackorder: false, imageMediaId: null, isActive: true
        };
    const next = applyRow(base, record, notes);
    const given = rowValues(record);
    next.options = axes.map((axis, at) => {
      const value = given[at] || (stored && axis.stored >= 0 ? stored.options[axis.stored] : '');
      if (!value) {
        throw new CsvGroupError(
          `Row ${record.line}: ` +
            (stored || given.some(Boolean) || current.options.length === 0
              ? `${axis.name} is missing`
              : 'say which variant this is, by SKU or option values')
        );
      }
      return value;
    });

    const priced = record.cells.base_price?.trim() || record.cells.sale_price?.trim();
    if (!priced && !stored && !options.draft) {
      throw new CsvGroupError(`Row ${record.line}: a new variant needs a price`);
    }
    if (stored) planned.set(stored.id, next);
    else fresh.push(next);
    lines.set(next, record.line);
  }

  const kept = current.variants.map((stored) => {
    const next = planned.get(stored.id);
    if (next) return next;
    const same = asSent(stored);
    same.options = axes.map((axis) => {
      if (axis.stored < 0) {
        throw new CsvGroupError(
          `Row ${rows[0].line}: adding the option ${axis.name} needs a row for every existing variant, ` +
            `and ${stored.title} (${stored.sku}) has none`
        );
      }
      return stored.options[axis.stored];
    });
    return same;
  });
  const variants = [...kept, ...fresh];

  const parsed = saveVariantsSchema.safeParse({
    version: current.version,
    options: planOptions(current, axes, variants),
    variants
  });
  if (!parsed.success) {
    const problems = parsed.error.issues.slice(0, 10).map((issue) => {
      const variant = issue.path[0] === 'variants' ? variants[Number(issue.path[1])] : undefined;
      const where = variant ? lines.get(variant) : undefined;
      const subject = where ? `Row ${where}` : variant ? `Variant ${variant.sku}` : `Row ${rows[0].line}`;
      return `${subject}: ${issue.message}`;
    });
    throw new CsvGroupError(problems.join('; '));
  }

  /* Both sides go through the schema, so trimming and key order cannot look like a change. */
  const before = saveVariantsSchema.safeParse({
    version: current.version,
    options: current.options,
    variants: current.variants.map(asSent)
  });
  const unchanged = before.success && JSON.stringify(before.data) === JSON.stringify(parsed.data);

  const changed = current.variants.filter((stored) => {
    const next = planned.get(stored.id);
    return next !== undefined && JSON.stringify({ ...next, ...asSent(stored) }) !== JSON.stringify(next);
  }).length;

  return {
    body: unchanged ? null : parsed.data,
    added: fresh.length,
    changed,
    untouched: current.variants.length - planned.size,
    notes: [...notes]
  };
}
