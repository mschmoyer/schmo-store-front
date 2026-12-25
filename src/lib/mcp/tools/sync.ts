/** Bringing products, stock and tracking over from ShipStation. */

import * as z from 'zod';
import { scheduleStoreDrain } from '@/lib/services/afterResponse';
import { startStoreSync } from '@/lib/services/syncStart';
import { readSyncStatus, type SyncStatus } from '@/lib/services/syncStatus';
import { CATALOGUE_CAP } from '@/lib/shipstation/skuWarnings';
import { SYNC_OPERATIONS } from '@/lib/shipstation/sync';
import { ToolError, defineTool, type ToolDefinition } from '../types';
import { clip, clipSku } from './clip';
import { SKU_ADVICE, STEP_NAMES, describeConnection, nameSteps, unfinishedSteps } from './sync-words';

const TIME_ZONE = 'UTC';
const MAX_SKUS = 25;
const count = z.number().int();

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;

/** Say how the sync stands in one or two sentences, claiming only what each part reports. */
function summarize(sync: SyncStatus): string {
  if (sync.queued) {
    const read = sync.steps.filter(({ state }) => state === 'running');
    const left = sync.steps.filter(({ state }) => state === 'waiting');
    return [
      'A sync is under way.',
      read.length > 0 && `Being read: ${nameSteps(read)}.`,
      left.length > 0 && `Still to come: ${nameSteps(left)}.`,
      'Check again in about a minute.',
    ].filter(Boolean).join(' ');
  }
  if (sync.running) return 'The Sync button in the admin is running a sync. It takes up to five minutes.';

  const unfinished = unfinishedSteps(sync);
  const never = sync.steps.filter(({ state }) => state === 'never');
  if (never.length === sync.steps.length) return 'Nothing has been synced yet.';
  return [
    unfinished.length === 0 && never.length === 0 && 'Every part of the last sync finished.',
    unfinished.length > 0 && `Did not finish: ${nameSteps(unfinished)}.`,
    never.length > 0 && `Not synced yet: ${nameSteps(never)}.`,
  ].filter(Boolean).join(' ');
}

/** Say how far the SKU check can be trusted. */
function skuNote({ checkedAt, skippedTooLarge, total }: SyncStatus['skus']): string | null {
  if (skippedTooLarge) {
    return (
      `SKUs were not checked at the last sync: ShipStation has more than ${CATALOGUE_CAP.toLocaleString('en-US')} products, ` +
      `which is too many. ${checkedAt ? 'This is from an earlier check.' : 'So it is not known whether any need attention.'}`
    );
  }
  if (!checkedAt) return 'SKUs have not been checked yet. That happens when a sync reads every product.';
  return total > MAX_SKUS ? `Showing ${MAX_SKUS} of ${total}.` : null;
}

const getStatus = defineTool({
  name: 'get_sync_status',
  title: 'ShipStation sync status',
  description:
    'Shows whether ShipStation is connected, how the last sync went, and which SKUs need attention. ' +
    'While a sync is under way it shows how far each part has got. A large sync moves on faster while someone checks, so ' +
    'call this about once a minute until `running` is false, then report what it did. ShipStation does not say how many ' +
    'pages there are, so do not estimate a percentage. Each part has its own result and time: one can fail while the ' +
    'others finish. The connection is judged by the last sync, not tested now. The SKU check is from the last time ' +
    'every product was read, so a fix made since then shows up after the next sync.',
  example: 'Did my ShipStation sync work?',
  scope: 'products:read',
  // It moves along a sync somebody already started, as every visit to the storefront does. It starts nothing.
  writes: false,
  idempotent: true,
  input: z.object({}),
  output: z.object({
    time_zone: z.string(),
    connection: z.object({
      state: z.enum(['connected', 'not_connected', 'switched_off', 'signed_out', 'refused']),
      message: z.string(),
      fix_at: z.string().nullable(),
    }),
    running: z.boolean(),
    summary: z.string(),
    parts: z.array(
      z.object({
        part: z.string(),
        state: z.enum(['waiting', 'running', 'done', 'out_of_time', 'failed', 'stopped', 'never']),
        pages_read: count.nullable().describe('Only while it is under way or stopped part way'),
        records: count.nullable().describe('Read from ShipStation'),
        added: count.nullable().describe('Null when not known'),
        updated: count.nullable(),
        last_ended_at: z.string().nullable().describe('When it last finished or failed'),
        problem: z.string().nullable(),
      })
    ),
    skus: z.object({
      checked_at: z.string().nullable(),
      need_attention: count,
      note: z.string().nullable(),
      items: z.array(
        z.object({
          sku: z.string(),
          what_is_wrong: z.string(),
          stock: z.enum(['updating', 'stopped', 'check']).describe('Whether its stock still follows ShipStation'),
          what_to_do: z.string(),
        })
      ),
    }),
  }),
  async run({ store, origin }) {
    const sync = await readSyncStatus(store.id);
    if (sync.queued) scheduleStoreDrain(store.id);

    const connection = describeConnection(sync.connection, origin);
    return {
      data: {
        time_zone: TIME_ZONE,
        connection: { state: sync.connection, message: connection.text, fix_at: connection.fixAt },
        running: sync.running,
        summary: summarize(sync),
        parts: sync.steps.map((step) => ({
          part: STEP_NAMES[step.operation],
          state: step.state,
          pages_read: step.pagesRead,
          records: step.records,
          added: step.added,
          updated: step.updated,
          last_ended_at: iso(step.finishedAt),
          problem: step.problem,
        })),
        skus: {
          checked_at: iso(sync.skus.checkedAt),
          need_attention: sync.skus.total,
          note: skuNote(sync.skus),
          items: sync.skus.items.slice(0, MAX_SKUS).map(({ kind, sku, message }) => ({
            sku: clipSku(sku),
            what_is_wrong: clip(message, 500) ?? '',
            ...SKU_ADVICE[kind],
          })),
        },
      },
    };
  },
});

const startSync = defineTool({
  name: 'start_sync',
  title: 'Start a ShipStation sync',
  description:
    'Starts bringing products, stock levels and tracking over from ShipStation. ' +
    'It answers at once, before anything has been synced: `started` only means that it is queued. Follow up with ' +
    'get_sync_status about a minute later, and again until `running` is false, before telling anyone that it worked. ' +
    'If a sync is already running, nothing is started and `already_running` is true. ShipStation has to be connected. ' +
    'It cannot connect ShipStation, sync one product alone or send orders. The same sync also runs by itself, up to ' +
    'once an hour while the store has visitors and daily otherwise, so this is for a change that should show up now.',
  example: 'Sync my products from ShipStation',
  scope: 'sync:run',
  writes: true,
  idempotent: true,
  input: z.object({}),
  output: z.object({
    started: z.boolean(),
    already_running: z.boolean(),
    message: z.string(),
    parts: z.array(z.string()).describe('What it brings over'),
  }),
  async run({ store, origin }) {
    const outcome = await startStoreSync(store.id);
    switch (outcome) {
      case 'started':
      case 'already_running': {
        scheduleStoreDrain(store.id);
        const started = outcome === 'started';
        return {
          data: {
            started,
            already_running: !started,
            message: started
              ? 'The sync is queued. Check get_sync_status in about a minute.'
              : 'A sync is already running, so another was not started. Check get_sync_status.',
            parts: SYNC_OPERATIONS.map((operation) => STEP_NAMES[operation]),
          },
        };
      }
      case 'refused':
        throw new ToolError(
          `ShipStation refused the saved API key, so nothing was started. Put in a new one at ${origin}/admin/integrations`
        );
      case 'unreachable':
        throw new ToolError('ShipStation is not answering, so nothing was started. Try again in a few minutes.');
      case 'unreadable':
        throw new ToolError(
          'RebelShops cannot read this store’s ShipStation connection at the moment, so nothing was started. ' +
            'The fault is on our side, and reconnecting will not fix it.'
        );
      default:
        throw new ToolError(`Nothing was started. ${describeConnection(outcome, origin).text}`);
    }
  },
});

/** Reading how a sync is going, and starting one. */
export const syncTools: readonly ToolDefinition[] = [getStatus, startSync];
