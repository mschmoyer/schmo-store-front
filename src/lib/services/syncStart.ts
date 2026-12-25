/** Starting a ShipStation sync without waiting for it. */

import { db } from '@/lib/database/connection';
import { runConnectionTest } from '@/lib/shipstation/connectionTest';
import { getIntegration } from '@/lib/shipstation/credentials';
import { ShipStationKeyError } from '@/lib/shipstation/crypto';
import { SYNC_OPERATIONS } from '@/lib/shipstation/sync';
import { enqueueStoreSync } from '@/lib/shipstation/syncOrchestrator';
import { readSyncStatus } from './syncStatus';

/**
 * What came of asking for a sync. Only `started` queued anything.
 *
 * `unreachable`: ShipStation did not answer. `unreadable`: this server cannot decrypt what is saved, which the
 * merchant cannot put right.
 */
export type StartOutcome =
  | 'started'
  | 'already_running'
  | 'not_connected'
  | 'switched_off'
  | 'signed_out'
  | 'refused'
  | 'unreachable'
  | 'unreadable';

/** The caller is waiting, and only needs to know whether ShipStation will have us. */
const TEST_LIMITS = { maxAttempts: 1, timeoutMs: 8_000 };

/**
 * Queue a full sync, unless one is under way or ShipStation will not have it.
 *
 * ShipStation is asked first. A sync that is going to be refused would otherwise look started, and fail a minute
 * later where nobody is watching. The caller still has to call `scheduleStoreDrain` for anything to run.
 *
 * @param storeId - The tenant.
 * @returns What came of it.
 */
export async function startStoreSync(storeId: string): Promise<StartOutcome> {
  let integration;
  try {
    integration = await getIntegration(storeId);
  } catch (error) {
    if (error instanceof ShipStationKeyError) return 'unreadable';
    throw error;
  }
  if (!integration?.credential) return 'not_connected';
  if (!integration.isActive) return 'switched_off';

  const before = await readSyncStatus(storeId);
  if (before.connection === 'signed_out') return 'signed_out';
  if (before.syncingCatalogue) return 'already_running';

  const test = await runConnectionTest(integration.credential, TEST_LIMITS);
  if (!test.success) {
    const { status = 0 } = test.details;
    if (status === 401) return typeof integration.credential === 'string' ? 'refused' : 'signed_out';
    // Asking is what finds out that a sign-in has ended, and that reads as no answer.
    if ((await readSyncStatus(storeId)).connection === 'signed_out') return 'signed_out';
    if (status === 0 || status >= 500) return 'unreachable';
    // Anything else is about warehouses alone. The other parts of the sync may still work, and each reports for itself.
  }

  // Two requests at once would both find nothing running, so only one gets the lock and the other leaves.
  // Everything in here runs on `client`. Asking the pool for a second connection while holding one would let
  // a few stores starting together block each other.
  const enqueued = await db.transaction(async (client) => {
    const { rows } = await client.query<{ mine: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtextextended('store_sync:' || $1::text, 0)) AS mine`,
      [storeId]
    );
    if (!rows[0].mine || (await readSyncStatus(storeId, client)).syncingCatalogue) return 0;
    return (await enqueueStoreSync(storeId, SYNC_OPERATIONS, client)).enqueued;
  });
  return enqueued > 0 ? 'started' : 'already_running';
}
