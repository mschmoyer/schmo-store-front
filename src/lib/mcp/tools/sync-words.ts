/** What the states of a sync mean to a merchant, for the tools that mention one. */

import type { ConnectionState, StepState, SyncStatus, SyncStep } from '@/lib/services/syncStatus';
import type { SkuWarningKind } from '@/lib/shipstation/skuConflicts';
import type { SyncOperation } from '@/lib/shipstation/sync';

/** What each part of a sync brings over. */
export const STEP_NAMES: Record<SyncOperation, string> = {
  warehouses: 'ship-from addresses',
  'inventory-warehouses': 'warehouses',
  'inventory-locations': 'warehouse locations',
  products: 'products',
  inventory: 'stock levels',
  shipments: 'shipments and tracking',
};

/** States in which a part of the sync did not get to the end. */
const UNFINISHED: ReadonlySet<StepState> = new Set(['failed', 'stopped', 'out_of_time']);

/** What each SKU problem does to the item, and what to do. Matches the table in `docs/shipstation-links.md`. */
export const SKU_ADVICE: Record<SkuWarningKind, { stock: 'updating' | 'stopped' | 'check'; what_to_do: string }> = {
  duplicate: {
    stock: 'updating',
    what_to_do: 'In ShipStation, give each of these products its own SKU, or keep only one of them.',
  },
  old_link: {
    stock: 'updating',
    what_to_do: 'Nothing has to be done. Stock and orders go by SKU, and the SKU is right.',
  },
  unlisted_link: {
    stock: 'updating',
    what_to_do: 'Nothing has to be done. Stock and orders go by SKU, and the SKU is right.',
  },
  sku_mismatch: {
    stock: 'stopped',
    what_to_do: 'Make the SKU the same here and in ShipStation, on whichever side is wrong, then sync again.',
  },
  crossed_link: {
    stock: 'check',
    what_to_do: 'Work out which item the ShipStation product really is, then make its SKU match in both places.',
  },
};

/**
 * Describe the connection to ShipStation.
 *
 * @param state - What is stored about it.
 * @param origin - The site, for the link.
 * @returns A sentence, and where to put it right when it needs that.
 */
export function describeConnection(state: ConnectionState, origin: string): { text: string; fixAt: string | null } {
  const fixAt = `${origin}/admin/integrations`;
  switch (state) {
    case 'connected':
      return { text: 'ShipStation is connected.', fixAt: null };
    case 'not_connected':
      return { text: `ShipStation is not connected. Connect it at ${fixAt}`, fixAt };
    case 'switched_off':
      return { text: `ShipStation is connected but switched off. Switch it on at ${fixAt}`, fixAt };
    case 'signed_out':
      return { text: `ShipStation has signed this store out. Reconnect it at ${fixAt}`, fixAt };
    case 'refused':
      return {
        text: `ShipStation refused the connection at the last sync. Unless it has been reconnected since, do that at ${fixAt}`,
        fixAt,
      };
  }
}

/**
 * Name the parts of a sync in a given state.
 *
 * @param steps - The parts.
 * @returns For example `products, stock levels`.
 */
export const nameSteps = (steps: readonly SyncStep[]): string =>
  steps.map(({ operation }) => STEP_NAMES[operation]).join(', ');

/**
 * Find the parts of a sync that did not finish.
 *
 * @param sync - The store's sync.
 * @returns Those that failed, stopped or ran out of time.
 */
export const unfinishedSteps = ({ steps }: SyncStatus): SyncStep[] => steps.filter(({ state }) => UNFINISHED.has(state));

/**
 * List what is wrong with a store's sync, apart from the connection.
 *
 * @param sync - The store's sync.
 * @returns A sentence each. Empty when nothing is known to be wrong, or when ShipStation was never connected.
 */
export function listProblems(sync: SyncStatus): string[] {
  if (sync.connection === 'not_connected') return [];
  const problems = unfinishedSteps(sync).map(
    (step) => `The last sync of ${STEP_NAMES[step.operation]} did not finish. ${step.problem}`
  );
  const { total } = sync.skus;
  if (total > 0) problems.push(`${total} ${total === 1 ? 'SKU needs' : 'SKUs need'} attention.`);
  return problems;
}
