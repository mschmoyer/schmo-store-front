/**
 * Keeping what a sync found wrong with SKUs, so it can be asked about later.
 *
 * Only a product list read to its end is judged, and each judgement replaces the last. A read that failed or
 * stopped early leaves the previous one standing: half a list makes sound links look broken.
 */

import { db } from '@/lib/database/connection';
import { judgeConflicts, type CatalogueRecord, type SkuConflict, type SkuWarning } from './skuConflicts';

/** Products one queued run will remember. The list is rewritten on every page, so this bounds the cost. */
export const CATALOGUE_CAP = 20_000;

/** Warnings kept. The rest are counted. */
const STORED_LIMIT = 200;

/** `store_integrations.sku_warnings`. */
export interface StoredSkuWarnings {
  total: number;
  items: SkuWarning[];
}

/** `sync_runs.catalogue`: the list so far, as `[id, sku]` pairs to keep it small. */
export interface CollectedCatalogue {
  records: [id: string, sku: string][];
  conflicts: SkuConflict[];
}

/**
 * SQL for a run's catalogue with one more page added. For the statement that advances the run, so that a page
 * counted as read is always one that was collected.
 *
 * Null once it is null: past the cap, or for a run whose start was never collected, what follows cannot be
 * judged. A page read twice is added once, and page 1 starts the list again.
 *
 * @param page - Placeholder holding the page number.
 * @param collected - Placeholder holding a {@link CollectedCatalogue} as JSON, or null for other operations.
 * @returns A `jsonb` expression over `sync_runs`.
 */
export function withPageSql(page: string, collected: string): string {
  return `CASE
    WHEN ${collected}::jsonb IS NULL THEN catalogue
    WHEN ${page}::int = 1 THEN ${collected}::jsonb
    WHEN catalogue IS NULL THEN NULL
    WHEN ${page}::int <= last_page_completed THEN catalogue
    WHEN jsonb_array_length(catalogue->'records') + jsonb_array_length(${collected}::jsonb->'records') > ${CATALOGUE_CAP}
      THEN NULL
    ELSE jsonb_build_object(
      'records', (catalogue->'records') || (${collected}::jsonb->'records'),
      'conflicts', (catalogue->'conflicts') || (${collected}::jsonb->'conflicts'))
  END`;
}

/**
 * Shape one page's findings for storing.
 *
 * @param page - What the page held and what did not fit.
 * @returns The compact form.
 */
export function compact(page: { records: CatalogueRecord[]; conflicts: SkuConflict[] }): CollectedCatalogue {
  return { records: page.records.map(({ id, sku }) => [id, sku]), conflicts: page.conflicts };
}

/**
 * Judge a queued run that has read its last page, and keep the result.
 *
 * @param runId - The run.
 * @param storeId - Store UUID.
 * @returns Nothing. A run with no complete list changes nothing, and a failure is logged: it must not undo a
 *   sync that worked.
 */
export async function judgeRun(runId: string, storeId: string): Promise<void> {
  try {
    const { rows } = await db.query<{ catalogue: CollectedCatalogue | null }>(
      'SELECT catalogue FROM sync_runs WHERE id = $1 AND store_id = $2',
      [runId, storeId]
    );
    const catalogue = rows[0]?.catalogue;
    if (!catalogue) return;
    const records = catalogue.records.map(([id, sku]) => ({ id, sku }));
    await storeSkuWarnings(storeId, judgeConflicts(catalogue.conflicts, records, true));
  } catch (error) {
    console.error('Failed to judge ShipStation SKU conflicts:', error);
  }
}

/**
 * Replace what is known to be wrong with a store's SKUs.
 *
 * @param storeId - Store UUID.
 * @param warnings - The judgement of a complete product list. Empty when all is well.
 * @returns Nothing. A failure is logged, for the same reason.
 */
export async function storeSkuWarnings(storeId: string, warnings: readonly SkuWarning[]): Promise<void> {
  const stored: StoredSkuWarnings = { total: warnings.length, items: warnings.slice(0, STORED_LIMIT) };
  try {
    await db.query(
      `UPDATE store_integrations SET sku_warnings = $2::jsonb, sku_warnings_at = NOW()
        WHERE store_id = $1 AND integration_type = 'shipstation'`,
      [storeId, JSON.stringify(stored)]
    );
  } catch (error) {
    console.error('Failed to store ShipStation SKU warnings:', error);
  }
}
