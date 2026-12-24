/**
 * Deciding which rows of an import belong to a product with options.
 *
 * Rows that do not are left to the one-row-per-product path, which behaves as it always has.
 */

import type { PoolClient } from 'pg';

import { hasOptionCells, textCell, type CsvRecord } from './csv-variants';

/** Rows that must be applied together. */
export interface RowGroup {
  handle: string;
  /** The product they are about, or null to create one. */
  productId: string | null;
  records: CsvRecord[];
  /** Why none of these rows can be applied. */
  error?: string;
}

/** How each row is to be handled. */
export interface Grouping {
  /** Rows of products with options, by line number. Rows of one group share one object. */
  groups: Map<number, RowGroup>;
  /** For other rows: the product a Variant ID names, by line number. */
  byVariantId: Map<number, string>;
}

/** A stored variant, as far as matching a row to a product needs. */
interface Known extends Record<string, unknown> {
  id: string;
  sku: string;
  product_id: string;
  slug: string;
  has_options: boolean;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Sort a file's rows.
 *
 * A row belongs to a product with options when its handle does, when its SKU or Variant ID is a
 * variant of one, or when the rows of its handle give option values.
 *
 * @param tx - The import's transaction.
 * @param storeId - The tenant.
 * @param records - Every row.
 * @returns The groups.
 */
export async function groupRows(
  tx: PoolClient,
  storeId: string,
  records: readonly CsvRecord[]
): Promise<Grouping> {
  const idOf = (record: CsvRecord): string => textCell(record.cells.variant_id).toLowerCase();
  const skuOf = (record: CsvRecord): string => textCell(record.cells.sku).toLowerCase();
  const handleOf = (record: CsvRecord): string => textCell(record.cells.slug);

  const { rows } = await tx.query<Known>(
    `SELECT v.id, lower(v.sku) AS sku, v.product_id, p.slug,
            EXISTS (SELECT 1 FROM product_options o
                     WHERE o.product_id = p.id AND o.store_id = p.store_id) AS has_options
       FROM product_variants v
       JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
      WHERE v.store_id = $1
        AND (lower(v.sku) = ANY($2::text[]) OR v.id = ANY($3::uuid[]) OR p.slug = ANY($4::text[]))`,
    [
      storeId,
      records.map(skuOf).filter(Boolean),
      records.map(idOf).filter((id) => UUID.test(id)),
      records.map(handleOf).filter(Boolean)
    ]
  );
  const ids = new Map(rows.map((row) => [row.id, row]));
  const skus = new Map(rows.map((row) => [row.sku, row]));
  const slugs = new Map(rows.map((row) => [row.slug, row]));
  const found = (record: CsvRecord): Known | undefined => ids.get(idOf(record)) ?? skus.get(skuOf(record));

  const byHandle = new Map<string, CsvRecord[]>();
  for (const record of records) {
    const handle = handleOf(record);
    if (handle) byHandle.set(handle, [...(byHandle.get(handle) ?? []), record]);
  }

  const groups = new Map<number, RowGroup>();
  const byProduct = new Map<string, RowGroup>();
  const assign = (group: RowGroup, members: readonly CsvRecord[]): void => {
    for (const record of members) groups.set(record.line, group);
  };

  for (const [handle, members] of byHandle) {
    const slug = slugs.get(handle);
    const matched = members.map(found);
    const isVariantGroup =
      slug?.has_options || matched.some((row) => row?.has_options) || hasOptionCells(members);
    if (!isVariantGroup) continue;

    const candidates = new Set(matched.flatMap((row) => (row ? [row.product_id] : [])));
    if (slug) candidates.add(slug.product_id);

    const [productId = null] = candidates;
    const group: RowGroup = { handle, productId, records: [...members] };
    const lines = members.map((record) => record.line).join(', ');
    if (candidates.size > 1) {
      group.error = `Rows ${lines} share the handle "${handle}" but match different products`;
    } else if (productId && !slug && members.some((r, at) => (skuOf(r) || idOf(r)) && !matched[at])) {
      /* A new handle is a rename only when every row is that product's. One copied SKU must not
       * rename and rewrite the product it was copied from. */
      const at = matched.findIndex(Boolean);
      const borrowed = members[at];
      group.error = borrowed
        ? `Row ${borrowed.line}: SKU ${textCell(borrowed.cells.sku) || matched[at]?.sku} already belongs to another ` +
          `product, and the handle "${handle}" is new. Use a different SKU.`
        : `Rows ${lines}: the handle "${handle}" is new`;
    } else if (productId) {
      const other = byProduct.get(productId);
      if (other) {
        const message = `Handles "${other.handle}" and "${handle}" are the same product (rows ${lines})`;
        other.error = message;
        group.error = message;
      }
      byProduct.set(productId, group);
    }
    assign(group, members);
  }

  /* Rows with no handle, such as a price list by SKU. */
  for (const record of records) {
    if (handleOf(record)) continue;
    const row = found(record);
    if (row?.has_options) {
      const group = byProduct.get(row.product_id) ?? { handle: '', productId: row.product_id, records: [] };
      byProduct.set(row.product_id, group);
      group.records.push(record);
      group.records.sort((a, b) => a.line - b.line);
      groups.set(record.line, group);
    } else if (hasOptionCells([record])) {
      groups.set(record.line, {
        handle: '',
        productId: null,
        records: [record],
        error: `Row ${record.line}: rows with option values need a Handle`
      });
    }
  }

  const byVariantId = new Map<number, string>();
  for (const record of records) {
    const row = ids.get(idOf(record));
    if (row && !row.has_options && !groups.has(record.line)) byVariantId.set(record.line, row.product_id);
  }
  return { groups, byVariantId };
}
