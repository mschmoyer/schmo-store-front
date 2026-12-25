/**
 * How a store's ShipStation sync is going, in words a merchant can be told.
 *
 * `store_integrations.sync_status` alone cannot answer this. The last step to finish writes "completed" there
 * even when an earlier one failed, so every step is read by itself.
 *
 * Stored errors are translated and never passed on: they hold whatever ShipStation sent.
 */

import { db, type Queryable } from '@/lib/database/connection';
import { RECONNECT_MESSAGE } from '@/lib/shipstation/credential';
import type { SkuWarning } from '@/lib/shipstation/skuConflicts';
import { CATALOGUE_CAP, type StoredSkuWarnings } from '@/lib/shipstation/skuWarnings';
import { PRODUCTS_ENDPOINT_UNAVAILABLE, SYNC_OPERATIONS, type SyncOperation } from '@/lib/shipstation/sync';

/** The Sync button runs inside one request, which the host stops after this long. */
const BUTTON_SYNC_SECONDS = 300;

/** Steps that finished this close together were one sync. */
const ONE_SYNC_MS = 15 * 60_000;

/**
 * Whether the store can reach ShipStation, going by what is stored. `connected` means that details are saved
 * and the last sync was not turned away. Nothing is tested here.
 */
export type ConnectionState = 'connected' | 'not_connected' | 'switched_off' | 'signed_out' | 'refused';

/**
 * `waiting`: queued. `running`: at least one page read. `done`: read to the end. `out_of_time`: the Sync
 * button stopped before the end. `failed`: stopped on an error. `stopped`: left unfinished with nothing queued
 * to finish it. `never`: not synced yet.
 */
export type StepState = 'waiting' | 'running' | 'done' | 'out_of_time' | 'failed' | 'stopped' | 'never';

/** One part of a sync. */
export interface SyncStep {
  operation: SyncOperation;
  state: StepState;
  /** While it is under way, what has been read so far. */
  pagesRead: number | null;
  records: number | null;
  added: number | null;
  updated: number | null;
  finishedAt: Date | null;
  /** What went wrong, in plain words. */
  problem: string | null;
}

/** What is wrong with SKUs, going by the last product list read to its end. */
export interface SkuCheck {
  /** Null when the products were never read to the end. */
  checkedAt: Date | null;
  total: number;
  items: SkuWarning[];
  /** The last sync read more products than can be checked, so anything here is from an earlier one. */
  skippedTooLarge: boolean;
}

/** See {@link readSyncStatus}. */
export interface SyncStatus {
  connection: ConnectionState;
  /** Work is waiting in the queue, for {@link scheduleStoreDrain} to run. */
  queued: boolean;
  /** Something is under way, from the queue or from the admin's Sync button. */
  running: boolean;
  /** Orders' tracking is checked by itself through the day. True when more than that is under way. */
  syncingCatalogue: boolean;
  steps: SyncStep[];
  skus: SkuCheck;
}

type IntegrationRow = {
  is_active: boolean;
  has_credentials: boolean;
  signed_out: boolean;
  marked_running: boolean;
  sku_warnings: StoredSkuWarnings | null;
  sku_warnings_at: Date | null;
  skipped_too_large: boolean;
};

type StepRow = {
  operation: SyncOperation;
  opened_at: Date | null;
  open_pages: number | null;
  open_records: number | null;
  queued: boolean;
  ended_at: Date | null;
  ended_status: 'completed' | 'failed' | null;
  processed: number | null;
  added: number | null;
  updated: number | null;
  error: string | null;
  logged_at: Date | null;
  logged_success: boolean | null;
  logged_records: number | null;
  logged_truncated: boolean | null;
  logged_error: string | null;
};

/**
 * Read a store's sync, from the connection down to each step.
 *
 * @param storeId - The tenant.
 * @param on - The pool or an open transaction.
 * @returns What is stored. No call is made to ShipStation.
 */
export async function readSyncStatus(storeId: string, on: Queryable = db): Promise<SyncStatus> {
  // One after the other: a transaction has a single connection, which takes one query at a time.
  const [integration] = await readIntegration(storeId, on);
  const stepRows = await readSteps(storeId, on);
  const steps = stepRows.map(toStep);
  const queued = stepRows.some((row) => row.queued);
  // The queue marks the store as running too, so the mark only means the button when nothing is queued.
  const button = !queued && (integration?.marked_running ?? false);

  return {
    connection: connectionState(integration, stepRows, steps),
    queued,
    running: queued || button,
    syncingCatalogue: button || stepRows.some((row) => row.queued && row.operation !== 'shipments'),
    steps,
    skus: {
      checkedAt: integration?.sku_warnings_at ?? null,
      total: integration?.sku_warnings?.total ?? 0,
      items: integration?.sku_warnings?.items ?? [],
      skippedTooLarge: integration?.skipped_too_large ?? false,
    },
  };
}

/** Everything but the credentials themselves. */
async function readIntegration(storeId: string, on: Queryable): Promise<IntegrationRow[]> {
  const { rows } = await on.query<IntegrationRow>(
    `SELECT COALESCE(si.is_active, FALSE) AS is_active,
            si.has_credentials,
            si.oauth_rejected_at IS NOT NULL AS signed_out,
            si.sync_status = 'running'
              AND si.updated_at > LOCALTIMESTAMP - make_interval(secs => $2) AS marked_running,
            si.sku_warnings,
            si.sku_warnings_at,
            EXISTS (
              SELECT 1 FROM sync_runs r
               WHERE r.store_id = si.store_id AND r.operation = 'products' AND r.status = 'completed'
                 AND r.records_processed > $3
                 AND (si.sku_warnings_at IS NULL OR r.started_at > si.sku_warnings_at)
            ) AS skipped_too_large
       FROM store_integrations si
      WHERE si.store_id = $1 AND si.integration_type = 'shipstation'`,
    [storeId, BUTTON_SYNC_SECONDS, CATALOGUE_CAP]
  );
  return rows;
}

/**
 * Read where each step stands.
 *
 * Only a queued run keeps a row in `sync_runs`, and only that says what was added. The Sync button leaves
 * nothing but its log entry, so both are read and the later one wins.
 */
async function readSteps(storeId: string, on: Queryable): Promise<StepRow[]> {
  const { rows } = await on.query<StepRow>(
    `SELECT step.operation,
            open.started_at::timestamptz AS opened_at,
            open.last_page_completed AS open_pages,
            open.records_processed AS open_records,
            COALESCE(open.queued, FALSE) AS queued,
            ended.finished_at::timestamptz AS ended_at,
            ended.status AS ended_status,
            ended.records_processed AS processed,
            ended.records_added AS added,
            ended.records_updated AS updated,
            ended.error_message AS error,
            log.timestamp AS logged_at,
            (log.entry->>'success')::boolean AS logged_success,
            (log.entry->>'recordsProcessed')::int AS logged_records,
            (log.entry->>'truncated')::boolean AS logged_truncated,
            log.entry->>'error' AS logged_error
       FROM unnest($2::text[]) WITH ORDINALITY AS step(operation, position)
       LEFT JOIN LATERAL (
         SELECT r.started_at, r.last_page_completed, r.records_processed,
                EXISTS (
                  SELECT 1 FROM job_queue j
                   WHERE j.store_id = r.store_id AND j.job_type = 'shipstation_sync_page'
                     AND j.status IN ('pending', 'processing', 'retrying')
                     AND j.payload->>'run_id' = r.id::text
                ) AS queued
           FROM sync_runs r
          WHERE r.store_id = $1 AND r.operation = step.operation AND r.status = 'running'
          ORDER BY r.started_at DESC LIMIT 1
       ) open ON TRUE
       LEFT JOIN LATERAL (
         SELECT r.* FROM sync_runs r
          WHERE r.store_id = $1 AND r.operation = step.operation AND r.status IN ('completed', 'failed')
            AND r.finished_at IS NOT NULL
          ORDER BY r.finished_at DESC LIMIT 1
       ) ended ON TRUE
       LEFT JOIN LATERAL (
         SELECT l.timestamp, l.results->0 AS entry FROM sync_logs l
          WHERE l.store_id = $1 AND l.results->0->>'operation' = step.operation
          ORDER BY l.timestamp DESC LIMIT 1
       ) log ON TRUE
      ORDER BY step.position`,
    [storeId, SYNC_OPERATIONS]
  );
  return rows;
}

/** A queued run is logged moments after it ends, so its own row is the better account of the same thing. */
const LOGGED_AFTER_MS = 10_000;

/** Turn a row into the step's state. */
function toStep(row: StepRow): SyncStep {
  const fromRun =
    row.ended_at !== null &&
    (row.logged_at === null || row.ended_at.getTime() >= row.logged_at.getTime() - LOGGED_AFTER_MS);
  const finishedAt = fromRun ? row.ended_at : row.logged_at;
  const step: SyncStep = {
    operation: row.operation,
    state: 'never',
    pagesRead: null,
    records: null,
    added: null,
    updated: null,
    finishedAt,
    problem: null,
  };

  if (row.queued) {
    const state = row.open_pages ? 'running' : 'waiting';
    return { ...step, state, pagesRead: row.open_pages, records: row.open_records };
  }
  // Nothing will finish this run, and nothing has done its work since.
  if (row.opened_at !== null && (finishedAt === null || finishedAt < row.opened_at)) {
    const problem = 'It was interrupted before it finished. Starting a sync picks it up.';
    return { ...step, state: 'stopped', pagesRead: row.open_pages, records: row.open_records, problem };
  }
  if (finishedAt === null) return step;

  const failed = fromRun ? row.ended_status === 'failed' : row.logged_success === false;
  const cutShort = !fromRun && row.logged_truncated === true;
  return {
    ...step,
    state: failed ? 'failed' : cutShort ? 'out_of_time' : 'done',
    records: fromRun ? row.processed : row.logged_records,
    added: fromRun ? row.added : null,
    updated: fromRun ? row.updated : null,
    problem: failed
      ? explain(fromRun ? row.error : row.logged_error).text
      : cutShort
        ? 'It ran out of time before the last page.'
        : null,
  };
}

/** A stored error in plain words, and whether it means that ShipStation turned the store away. */
function explain(error: string | null): { text: string; turnedAway: boolean } {
  const found = (text: string, turnedAway = false) => ({ text, turnedAway });
  const status = Number(/HTTP (\d{3})/.exec(error ?? '')?.[1]);

  if (error?.includes(RECONNECT_MESSAGE)) return found('ShipStation has signed this store out.', true);
  if (error?.includes(PRODUCTS_ENDPOINT_UNAVAILABLE)) {
    return found('This ShipStation account does not share its product list, so names, prices and pictures cannot come from it.');
  }
  if (error?.includes('is inactive')) return found('ShipStation was disconnected or switched off.');
  if (status === 401) return found('ShipStation refused the connection.', true);
  if (status === 403) return found('ShipStation does not let this connection read that.');
  if (status === 429) return found('ShipStation asked for fewer requests. A later sync should get through.');
  if (status >= 500 || /timed out|network error/.test(error ?? '')) {
    return found('ShipStation did not answer. Try again in a few minutes.');
  }
  return found('It stopped on an unexpected error.');
}

/** Judge the connection from what is saved and how the last sync went. */
function connectionState(
  integration: IntegrationRow | undefined,
  rows: readonly StepRow[],
  steps: readonly SyncStep[]
): ConnectionState {
  if (!integration?.has_credentials) return 'not_connected';
  if (!integration.is_active) return 'switched_off';
  if (integration.signed_out) return 'signed_out';

  // A single refused step can be something this ShipStation account does not include. All of them is the key.
  const ends = steps.flatMap(({ finishedAt }) => (finishedAt ? [finishedAt.getTime()] : []));
  const lastSync = steps.flatMap((step, at) =>
    step.finishedAt && step.finishedAt.getTime() > Math.max(...ends) - ONE_SYNC_MS ? [{ step, row: rows[at] }] : []
  );
  const refused = lastSync.every(
    ({ step, row }) => step.state === 'failed' && explain(row.error ?? row.logged_error).turnedAway
  );
  return lastSync.length > 0 && refused ? 'refused' : 'connected';
}
