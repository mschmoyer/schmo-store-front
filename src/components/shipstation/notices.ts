/** What the ShipStation card says about something that has just happened. */

import type { BannerTone } from '@/components/wizard';
import { SaveRefused } from '@/components/admin/integration';
import { readSyncWarnings, syncWarningsTitle } from '@/components/admin/sync-warnings';
import { KEY_FAILURE_TITLES, SIGN_IN_COPY, neverReached, type SignInResult } from './outcomes';

/** One banner. It stays until the merchant does something else. */
export interface Notice {
  tone: BannerTone;
  title: string;
  text: string;
  items?: string[];
  /** Offer to subscribe to tracking events again. */
  retryTracking?: boolean;
}

/** What `POST /api/admin/integrations/shipstation/test` answers. */
export interface ConnectionTestAnswer {
  success?: boolean;
  /** Present when ShipStation was asked, whatever it said. */
  data?: { message: string; suggestion?: string; details?: { status?: number } };
  /** Present when we did not get as far as asking. */
  error?: string;
}

/** What `POST /api/admin/sync/all` answers. */
export interface SyncAnswer {
  success?: boolean;
  data?: Partial<Record<'products' | 'inventory' | 'warehouses' | 'locations', { totalCount?: number }>>;
  /** One `operation: reason` per part that failed. */
  errors?: string[];
  warnings?: string[];
  truncated?: boolean;
  /** Present when it never began. */
  error?: string;
}

/** The store works; only news of shipped orders is in doubt. */
export const TRACKING_UNCONFIRMED: Notice = {
  tone: 'warning',
  title: 'Connected, but tracking may be slower',
  text: 'We couldn’t confirm that ShipStation will tell us when orders ship, so tracking numbers may wait for a sync. You don’t need to connect again.',
  retryTracking: true,
};

/** After asking again, and being told yes. */
export const TRACKING_CONFIRMED: Notice = {
  tone: 'success',
  title: 'Tracking confirmed',
  text: 'ShipStation will tell us when orders ship.',
};

/** After switching a stored connection back on. */
export const BACK_ON: Notice = {
  tone: 'success',
  title: 'ShipStation is back on',
  text: 'Sync now to catch up. Orders that didn’t go out are marked on your orders page, where you can send them.',
};

const NO_ANSWER = 'We couldn’t reach the server. Check your connection and try again.';

/** The names a merchant would use for the parts of a sync. */
const SYNC_PARTS: Record<string, string> = {
  products: 'Products',
  inventory: 'Stock levels',
  warehouses: 'Warehouses',
  'inventory-warehouses': 'Inventory warehouses',
  'inventory-locations': 'Inventory locations',
  shipments: 'Tracking',
};

/**
 * End a message from the server so another sentence can follow it.
 *
 * @param text - The message.
 * @returns It, with a full stop when it had none.
 */
export function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

/**
 * Say how a trip to ShipStation's sign-in ended.
 *
 * @param result - What came back in the address.
 * @returns The notice.
 */
export function signInNotice(result: SignInResult): Notice {
  if (result.outcome !== 'connected') return { tone: 'warning', ...SIGN_IN_COPY[result.outcome] };
  return result.trackingUnconfirmed ? TRACKING_UNCONFIRMED : { tone: 'success', ...SIGN_IN_COPY.connected };
}

/**
 * Class a failed connection test the way the setup wizard does.
 *
 * @param answer - What the test route said, or null when it could not be read.
 * @returns A key of `KEY_FAILURE_TITLES`, or null when ShipStation was never asked.
 */
export function classifyTest(answer: ConnectionTestAnswer | null): string | null {
  if (!answer?.data) return null;
  switch (answer.data.details?.status) {
    case 401:
      return 'invalid_key';
    case 403:
      return 'forbidden';
    case 429:
      return 'rate_limited';
    case 0:
      return 'network_error';
    default:
      return 'unexpected';
  }
}

/**
 * Whether ShipStation turned the credential itself down, so that only another one will help.
 *
 * @param answer - What the test route said.
 * @returns `false` for every failure that says nothing about the key.
 */
export function isRejected(answer: ConnectionTestAnswer | null): boolean {
  return ['invalid_key', 'forbidden'].includes(classifyTest(answer) ?? '');
}

/** Endings whose title says the same as the server's first sentence, leaving only its second to add. */
const TITLE_SAYS_IT = ['invalid_key', 'rate_limited', 'network_error'];

/** ShipStation's reason and what to do about it, or why we never got one. */
function testReason(answer: ConnectionTestAnswer | null): string {
  if (!answer?.data) return sentence(answer?.error ?? NO_ANSWER);
  const { message, suggestion } = answer.data;
  if (!suggestion) return message;
  return TITLE_SAYS_IT.includes(classifyTest(answer) ?? '') ? suggestion : `${message} ${suggestion}`;
}

/**
 * Say why a typed key failed its test. Nothing is ever stored by one.
 *
 * @param answer - What the test route said, or null when it could not be read.
 * @param stillUsing - What the store goes on using, as a sentence. Empty when it has no connection.
 * @returns The notice.
 */
export function keyFailedNotice(answer: ConnectionTestAnswer | null, stillUsing: string): Notice {
  const status = classifyTest(answer);
  return {
    tone: status && neverReached(status) ? 'warning' : 'danger',
    title: status ? KEY_FAILURE_TITLES[status] : 'We couldn’t test that key',
    text: `${testReason(answer)} Nothing was saved. ${stillUsing}`.trim(),
  };
}

/**
 * Say why the stored connection failed its check. Only ShipStation turning it down is bad news about it.
 *
 * @param answer - What the test route said, or null when it could not be read.
 * @returns The notice.
 */
export function checkFailedNotice(answer: ConnectionTestAnswer | null): Notice {
  const status = classifyTest(answer);
  if (status === 'invalid_key') {
    return {
      tone: 'danger',
      title: 'ShipStation rejected your key',
      text: `${testReason(answer)} Products and stock can’t update, and new orders can’t be sent, until your store has a key that works.`,
    };
  }
  if (status === 'forbidden') {
    return {
      tone: 'danger',
      title: 'ShipStation won’t show us your account',
      text: `${testReason(answer)} Products and stock may not update until that’s fixed.`,
    };
  }
  return {
    tone: 'warning',
    title: status ? KEY_FAILURE_TITLES[status] : 'We couldn’t check your connection',
    text: `${testReason(answer)} Your connection is still saved.`,
  };
}

/**
 * Say why something was not saved, without claiming to know when we do not.
 *
 * @param error - What the save rejected with. Only {@link SaveRefused} means nothing was stored.
 * @param refusedTitle - What did not happen.
 * @param refusedText - What is still true because of that.
 * @returns The notice.
 */
export function saveFailedNotice(error: unknown, refusedTitle: string, refusedText: string): Notice {
  if (error instanceof SaveRefused) {
    return { tone: 'danger', title: refusedTitle, text: `${sentence(error.message)} ${refusedText}` };
  }
  return {
    tone: 'danger',
    title: 'We couldn’t confirm the save',
    text: 'We didn’t get a clear answer from the server, so this may or may not be stored. Try again.',
  };
}

/**
 * Say what a sync did. Only one that finished with nothing left over is called complete.
 *
 * @param answer - What the sync route said, or null when nothing readable came back.
 * @returns One notice for each thing the merchant should know, worst first.
 */
export function syncNotices(answer: SyncAnswer | null): Notice[] {
  if (!answer) {
    return [
      {
        tone: 'danger',
        title: 'We lost touch with the sync',
        text: 'We didn’t hear how it ended, so some products or stock levels may be out of date. Wait a few minutes, then sync again.',
      },
    ];
  }
  if (answer.error) return [{ tone: 'danger', title: 'The sync didn’t start', text: sentence(answer.error) }];

  const count = (part: keyof NonNullable<SyncAnswer['data']>): number => answer.data?.[part]?.totalCount ?? 0;
  const cameIn = `We read ${plural(count('products'), 'product')}, ${plural(count('inventory'), 'stock level')}, ${plural(count('warehouses'), 'warehouse')} and ${plural(count('locations'), 'location')} from ShipStation.`;
  const notices: Notice[] = [];

  if (!answer.success) {
    notices.push({
      tone: 'danger',
      title: 'Some of the sync didn’t finish',
      text: `${cameIn} These parts stopped early, so they may be out of date:`,
      items: (answer.errors ?? []).map((line) => {
        const [part, ...reason] = line.split(': ');
        return `${SYNC_PARTS[part] ?? part}: ${reason.join(': ')}`;
      }),
    });
  }
  if (answer.truncated) {
    notices.push({
      tone: 'warning',
      title: 'The sync stopped before the end',
      text: `${notices.length > 0 ? '' : `${cameIn} `}There was more than one sync can read. What we did read is saved.`,
    });
  }
  const warnings = readSyncWarnings(answer);
  if (warnings.length > 0) {
    notices.push({
      tone: 'warning',
      title: syncWarningsTitle(warnings.length),
      text: `${notices.length > 0 ? '' : `${cameIn} `}These didn’t match:`,
      items: warnings,
    });
  }
  return notices.length > 0 ? notices : [{ tone: 'success', title: 'Sync complete', text: cameIn }];
}
