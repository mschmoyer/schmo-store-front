/**
 * Applying the rows of one product with options, inside the import's transaction.
 *
 * The caller wraps each group in a savepoint: anything thrown here must roll the whole group back.
 */

import type { PoolClient } from 'pg';

import { AdminApiError } from '@/lib/api/AdminApiError';
import { assertNewMediaStored } from '@/lib/media/references';
import { mediaUrl } from '@/lib/media/store';

import { parseCell, type CsvColumn } from './csv';
import { CsvGroupError, planVariants, textCell, VARIANT_CELLS, type CsvRecord } from './csv-variants';
import { recordSlugChange, slugify, uniqueProductSlug } from './slug';
import { readProductVariants, saveProductVariants } from './variants.db';

/** The fields the ShipStation sync also writes, and so the only ones worth claiming. */
export const SYNCED_FIELDS = [
  'name',
  'short_description',
  'base_price',
  'featured_image_url',
  'status',
  'category_id',
  'sku'
];

/** Product columns that, with options, are a summary of the variants and cannot be written. */
const SUMMARY_COLUMNS = new Set<string>([...VARIANT_CELLS, 'slug']);

/**
 * Whether an imported cell matches what is already stored.
 *
 * Compared loosely on purpose. A price arrives from Postgres as the string `"249.00"` and from the
 * file as the number `249`; a strict comparison would call those different and claim the field.
 * Arrays compare element-wise so tag order is significant: reordering tags *is* an edit.
 *
 * @param stored - The value currently in the database.
 * @param incoming - The parsed cell.
 * @returns Whether they mean the same thing.
 */
export function sameStoredValue(stored: unknown, incoming: unknown): boolean {
  if (stored === null || stored === undefined) {
    return incoming === null || incoming === undefined || incoming === '';
  }
  if (incoming === null || incoming === undefined) return false;

  if (Array.isArray(stored) || Array.isArray(incoming)) {
    const a = Array.isArray(stored) ? stored.map(String) : [String(stored)];
    const b = Array.isArray(incoming) ? incoming.map(String) : [String(incoming)];
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }

  if (typeof incoming === 'number' || typeof stored === 'number') {
    const a = Number(stored);
    const b = Number(incoming);
    if (Number.isFinite(a) && Number.isFinite(b)) return a === b;
  }

  if (typeof incoming === 'boolean' || typeof stored === 'boolean') {
    return Boolean(stored) === Boolean(incoming);
  }

  return String(stored).trim() === String(incoming).trim();
}

/** What the import did with one product and its variants. */
export interface GroupResult {
  action: 'create' | 'update' | 'skip';
  sku: string;
  handle: string;
  message?: string;
  fields: string[];
  /** Stored variants no row mentioned. */
  untouched: number;
}

/** One product's rows, and what is needed to apply them. */
export interface VariantGroup {
  storeId: string;
  userId: string | null;
  /** The product the rows are about, or null to create one. */
  productId: string | null;
  handle: string;
  records: CsvRecord[];
  /** The file's columns, one per database field. */
  columns: CsvColumn[];
  /** Turns a category name into its id, creating it when new. */
  resolveCategory: (name: string) => Promise<string | undefined>;
}

/**
 * Read the product's own fields: the first row that says anything wins, as Shopify writes them.
 *
 * @param group - The rows.
 * @returns Column and value for each field the file gives.
 */
async function productFields(group: VariantGroup): Promise<[string, unknown][]> {
  const fields: [string, unknown][] = [];
  for (const column of group.columns) {
    const name = column.column;
    if (!name || column.variantOnly || SUMMARY_COLUMNS.has(name)) continue;
    const record = group.records.find((entry) => entry.cells[name]?.trim());
    if (!record) continue;
    let value: unknown;
    try {
      value = parseCell(record.cells[name], column.type);
    } catch (error) {
      throw new CsvGroupError(`Row ${record.line}: ${(error as Error).message}`);
    }
    if (column.type === 'category') value = await group.resolveCategory(String(value));
    if (value !== undefined) fields.push([name, value]);
  }
  return fields;
}

/**
 * Create the product a group describes. Its variants are written afterwards.
 *
 * @param tx - The import's transaction.
 * @param group - The rows.
 * @param fields - The product's own fields.
 * @param skuBase - For a first row that names no SKU.
 * @returns The new product.
 */
async function createProduct(
  tx: PoolClient,
  group: VariantGroup,
  fields: [string, unknown][],
  skuBase: string
): Promise<Record<string, unknown> & { id: string; slug: string; sku: string }> {
  const first = group.records[0];
  const name = fields.find(([column]) => column === 'name')?.[1];
  if (!name) throw new CsvGroupError(`Row ${first.line}: new products need a Title`);

  const slug = await uniqueProductSlug(group.storeId, group.handle || String(name), undefined, tx);
  const sku = textCell(first.cells.sku) || `${skuBase}-${first.line}`;
  const price = textCell(first.cells.base_price) || textCell(first.cells.sale_price);
  const columns = new Map<string, unknown>([
    ['store_id', group.storeId],
    ['sku', sku],
    ['slug', slug],
    ['status', 'draft'],
    ...fields,
    ['base_price', price ? parseCell(price, 'number') : 0],
    ['field_locks', [...fields.map(([column]) => column), 'sku', 'base_price'].filter((c) => SYNCED_FIELDS.includes(c))]
  ]);
  const values = [...columns.values()];
  const { rows } = await tx.query<Record<string, unknown> & { id: string; slug: string; sku: string }>(
    `INSERT INTO products (${[...columns.keys()].join(', ')})
     VALUES (${values.map((_, n) => `$${n + 1}`).join(', ')})
     RETURNING *`,
    values
  );
  await assertNewMediaStored(tx, null, values);
  return rows[0];
}

/**
 * Create or update one product with options from its rows.
 *
 * @param tx - The import's transaction, inside a savepoint.
 * @param group - The rows and where they go.
 * @returns What happened.
 * @throws {CsvGroupError} When a row cannot be applied. Roll the savepoint back.
 */
export async function applyVariantGroup(tx: PoolClient, group: VariantGroup): Promise<GroupResult> {
  const { storeId, handle, records } = group;
  const fields = await productFields(group);
  const title = String(fields.find(([column]) => column === 'name')?.[1] ?? '');
  const skuBase = slugify(handle || title).toUpperCase().slice(0, 40) || 'SKU';
  const applied: string[] = [];
  let product: Record<string, unknown> & { id: string; slug: string; sku: string };

  if (group.productId) {
    const found = await tx.query<Record<string, unknown> & { id: string; slug: string; sku: string }>(
      'SELECT * FROM products WHERE id = $1 AND store_id = $2 FOR UPDATE',
      [group.productId, storeId]
    );
    if (!found.rows[0]) throw new AdminApiError('Product not found', 404);
    product = found.rows[0];

    const changes = fields.filter(([column, value]) => !sameStoredValue(product[column], value));
    let newSlug: string | null = null;
    if (handle && handle !== product.slug) {
      const candidate = await uniqueProductSlug(storeId, handle, product.id, tx);
      if (candidate !== product.slug) newSlug = candidate;
    }
    if (newSlug) changes.push(['slug', newSlug]);

    if (changes.length > 0) {
      const values = changes.map(([, value]) => value);
      await tx.query(
        `UPDATE products SET ${changes.map(([column], n) => `${column} = $${n + 1}`).join(', ')}, updated_at = NOW()
          WHERE id = $${values.length + 1} AND store_id = $${values.length + 2}`,
        [...values, product.id, storeId]
      );
      await assertNewMediaStored(tx, product, values);
      const locks = changes.map(([column]) => column).filter((c) => SYNCED_FIELDS.includes(c));
      if (locks.length > 0) {
        await tx.query('SELECT lock_product_fields($1, $2, $3::text[])', [storeId, product.id, locks]);
      }
      if (newSlug) await recordSlugChange(storeId, product.id, product.slug, newSlug, tx);
      applied.push(...changes.map(([column]) => column));
    }
  } else {
    product = await createProduct(tx, group, fields, skuBase);
    applied.push(...fields.map(([column]) => column));
  }

  const current = await readProductVariants(storeId, product.id, tx);
  if (!current) throw new AdminApiError('Product not found', 404);
  const created = !group.productId;
  const status = fields.find(([column]) => column === 'status')?.[1] ?? (created ? 'draft' : product.status);
  const plan = planVariants(records, current, { created, draft: created && status !== 'active', skuBase });

  if (plan.body) {
    await assertNewMediaStored(
      tx,
      current.variants.map((variant) => variant.imageUrl),
      plan.body.variants.map((variant) => (variant.imageMediaId ? mediaUrl(variant.imageMediaId) : null))
    );
    await saveProductVariants(storeId, product.id, plan.body, group.userId, tx);
    /* The save checks its constraints at once; the next one in this transaction needs them deferred
     * again, as it would find them in a transaction of its own. */
    await tx.query('SET CONSTRAINTS product_variants_product_option_key DEFERRED');
    applied.push('variants');
  }

  const messages = [...plan.notes];
  if (!created && plan.added > 0) messages.push(`${plan.added} variants added`);
  if (!created && plan.changed > 0) messages.push(`${plan.changed} variants changed`);
  if (!created && plan.untouched > 0) {
    messages.push(`${plan.untouched} variants not in the file were left unchanged`);
  }
  const action = created ? 'create' : applied.length > 0 ? 'update' : 'skip';
  if (action === 'skip') messages.unshift('No changes');

  return {
    action,
    sku: textCell(records[0].cells.sku) || product.sku,
    handle: handle || product.slug,
    ...(messages.length > 0 ? { message: messages.join('. ') } : {}),
    fields: applied,
    untouched: created ? 0 : plan.untouched
  };
}
