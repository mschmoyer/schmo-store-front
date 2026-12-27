/**
 * Units held for a checkout that has not finished.
 *
 * Until this existed, nothing stood between two shoppers opening a payment page for the same last
 * unit. Both could pay; the second payment then found no stock, and the order was never written.
 *
 * A hold is taken *before* Stripe is asked for a session, lasts as long as that session can be paid,
 * and ends one of three ways: the order is written (`sold`), Stripe says the session expired
 * (`expired`), or the shopper starts again (`cancelled`). If none of those is ever heard, it lapses
 * on its own: every reader ignores a row past `expires_at`, so no job has to run and a missed
 * webhook cannot strand stock.
 *
 * Every function here is safe to repeat. Releasing a released hold changes nothing.
 */

import { createHash } from 'crypto';

import type { PoolClient } from 'pg';

import { db } from '@/lib/database/connection';
import { sellableVariantStock } from '@/lib/inventory/sellable';

import { claimCouponUse, type CouponClaim } from './coupon-holds';
import type { PricedLineItem, RejectedLineItem } from './types';

/** How long a Stripe session can be paid. */
export const CHECKOUT_LIFETIME_SECONDS = 60 * 60;

/**
 * How much longer the units stay held. A payment made in the last second is reported a little after
 * it, and the units must still be there when it is.
 */
export const HOLD_GRACE_SECONDS = 10 * 60;

/**
 * The most of one item an order can hold. The storefront's quantity box stops here too, so only a
 * request that did not come from it can ask for more.
 */
export const MAX_UNITS_PER_ITEM = 99;

/** The most different items one order can hold, as many as the cart will show. */
export const MAX_ITEMS_PER_ORDER = 100;

/**
 * Unpaid checkouts one address may have open in one shop. Loose, because an office or a phone network
 * shares an address, and a finished checkout stops counting.
 */
export const MAX_OPEN_HOLDS = 10;

/** How a hold ended. */
export type HoldOutcome = 'sold' | 'expired' | 'cancelled';

/** What one variant has left, as read under lock. */
interface StockRow extends Record<string, unknown> {
  id: string;
  limited: boolean;
  available: number;
}

/**
 * Lock the products in a cart, always in the same order.
 *
 * @param client - An open transaction.
 * @param storeId - The tenant.
 * @param items - The cart lines.
 * @returns Nothing.
 */
export async function lockProducts(
  client: PoolClient,
  storeId: string,
  items: readonly Pick<PricedLineItem, 'productId'>[]
): Promise<void> {
  await client.query(
    `SELECT 1 FROM products WHERE store_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
    [storeId, [...new Set(items.map((item) => item.productId))]]
  );
}

/**
 * Find the lines there are not enough units for. Call after {@link lockProducts}.
 *
 * Quantities are added up per variant first: two lines of one unit each need two units.
 *
 * @param client - The transaction holding the product locks.
 * @param storeId - The tenant.
 * @param items - Cart lines with their variants resolved.
 * @param ownHoldId - A hold to ignore because it belongs to this checkout.
 * @returns One rejection per variant that is short, empty when everything is available.
 */
export async function findShortages(
  client: PoolClient,
  storeId: string,
  items: readonly PricedLineItem[],
  ownHoldId: string | null
): Promise<RejectedLineItem[]> {
  const wanted = new Map<string, { quantity: number; item: PricedLineItem }>();
  for (const item of items) {
    if (!item.variantId) continue;
    const seen = wanted.get(item.variantId);
    wanted.set(item.variantId, { item, quantity: (seen?.quantity ?? 0) + item.quantity });
  }
  if (wanted.size === 0) return [];

  const result = await client.query<StockRow>(
    `SELECT v.id, (v.track_inventory AND NOT v.allow_backorder) AS limited,
            ${sellableVariantStock('v', '$3')} AS available
       FROM product_variants v
      WHERE v.store_id = $1 AND v.id = ANY($2::uuid[])`,
    [storeId, [...wanted.keys()], ownHoldId]
  );

  const short: RejectedLineItem[] = [];
  for (const row of result.rows) {
    const want = wanted.get(row.id);
    if (!want || !row.limited || want.quantity <= row.available) continue;
    const available = Math.max(row.available, 0);
    const label = lineLabel(want.item);
    short.push({
      requestedId: want.item.productId,
      variantId: row.id,
      reason: available === 0 ? 'out_of_stock' : 'insufficient_stock',
      message:
        available === 0 ? `${label} is out of stock.` : `Only ${available} of ${label} left in stock.`,
      available,
    });
  }
  return short;
}

/**
 * Name a line the way a shopper would, choices included.
 *
 * @param item - The line.
 * @returns For example `Sortalis T-Shirt (Black / XL)`.
 */
export function lineLabel(item: Pick<PricedLineItem, 'name' | 'variantTitle'>): string {
  return item.variantTitle ? `${item.name} (${item.variantTitle})` : item.name;
}

/** What {@link holdStock} needs. */
export interface HoldStockInput {
  readonly storeId: string;
  readonly holdId: string;
  readonly items: readonly PricedLineItem[];
  /** When the Stripe session stops being payable, in epoch seconds. */
  readonly sessionExpiresAtSeconds: number;
  /** From {@link clientKey}. Null when the address is unknown. */
  readonly client?: string | null;
  /** The coupon discounting this checkout, to claim one use of. */
  readonly coupon?: CouponClaim | null;
}

/**
 * Reduce a shopper's address to something that can be counted but not read back at a glance.
 *
 * @param ip - The address, if known.
 * @returns A hash, or null.
 */
export function clientKey(ip: string | null): string | null {
  return ip ? createHash('sha256').update(`hold:${ip}`).digest('hex') : null;
}

/**
 * Whether an address already has as many unpaid checkouts open here as it may.
 *
 * Holding stock costs a visitor nothing, so without this one script could make a whole shop look
 * sold out.
 *
 * @param storeId - The tenant.
 * @param client - From {@link clientKey}.
 * @returns True when a new hold should be refused.
 */
export async function hasTooManyHolds(storeId: string, client: string | null): Promise<boolean> {
  if (!client) return false;
  const result = await db.query<{ open: number }>(
    `SELECT COUNT(DISTINCT hold_id)::int AS open FROM checkout_reservations
      WHERE store_id = $1 AND client_key = $2 AND released_at IS NULL AND expires_at > NOW()`,
    [storeId, client]
  );
  return result.rows[0].open >= MAX_OPEN_HOLDS;
}

/**
 * Hold a cart's units, and the coupon use that prices them: all of it or none.
 *
 * @param input - The cart, and the id this checkout attempt will be known by.
 * @returns The lines that are short. Empty means everything is now held.
 * @throws {CouponUnavailableError} When the coupon has no use left for this shopper.
 */
export async function holdStock(input: HoldStockInput): Promise<RejectedLineItem[]> {
  const { storeId, holdId, items } = input;

  return db.transaction(async (client) => {
    await lockProducts(client, storeId, items);
    const short = await findShortages(client, storeId, items, holdId);
    if (short.length > 0) return short;

    const quantities = new Map<string, { productId: string; quantity: number }>();
    for (const item of items) {
      if (!item.variantId) continue;
      const seen = quantities.get(item.variantId);
      quantities.set(item.variantId, {
        productId: item.productId,
        quantity: (seen?.quantity ?? 0) + item.quantity,
      });
    }

    await client.query(
      `INSERT INTO checkout_reservations
         (store_id, hold_id, product_id, variant_id, quantity, expires_at, client_key)
       SELECT $1, $2, l.product_id, l.variant_id, l.quantity, to_timestamp($6), $7
         FROM unnest($3::uuid[], $4::uuid[], $5::int[]) AS l (product_id, variant_id, quantity)
       ON CONFLICT (hold_id, variant_id) DO NOTHING`,
      [
        storeId,
        holdId,
        [...quantities.values()].map((line) => line.productId),
        [...quantities.keys()],
        [...quantities.values()].map((line) => line.quantity),
        input.sessionExpiresAtSeconds + HOLD_GRACE_SECONDS,
        input.client ?? null,
      ]
    );
    if (input.coupon) {
      const lapses = input.sessionExpiresAtSeconds + HOLD_GRACE_SECONDS;
      await claimCouponUse(client, storeId, holdId, input.coupon, lapses, input.client ?? null);
    }
    return [];
  });
}

/**
 * Record which Stripe session a hold belongs to, so the webhook can find it.
 *
 * @param on - The pool or an open transaction.
 * @param storeId - The tenant.
 * @param holdId - The hold.
 * @param sessionId - The Stripe Checkout Session id.
 * @param sessionExpiresAtSeconds - When Stripe says that session expires.
 * @returns Nothing.
 */
export async function attachHoldToSession(
  on: Pick<typeof db, 'query'>,
  storeId: string,
  holdId: string,
  sessionId: string,
  sessionExpiresAtSeconds: number
): Promise<void> {
  await on.query(
    `WITH coupon AS (
       UPDATE coupon_reservations SET expires_at = to_timestamp($4)
        WHERE store_id = $1 AND hold_id = $2 AND released_at IS NULL)
     UPDATE checkout_reservations
        SET stripe_checkout_session_id = $3, expires_at = to_timestamp($4)
      WHERE store_id = $1 AND hold_id = $2 AND released_at IS NULL`,
    [storeId, holdId, sessionId, sessionExpiresAtSeconds + HOLD_GRACE_SECONDS]
  );
}

/**
 * End a hold, on the stock and on the coupon.
 *
 * @param on - The pool or an open transaction.
 * @param storeId - The tenant.
 * @param holdId - The hold.
 * @param outcome - How it ended.
 * @returns How many lines were released; zero when it had already ended.
 */
export async function releaseHold(
  on: Pick<typeof db, 'query'>,
  storeId: string,
  holdId: string,
  outcome: HoldOutcome
): Promise<number> {
  const result = await on.query(
    `WITH coupon AS (
       UPDATE coupon_reservations SET released_at = NOW()
        WHERE store_id = $1 AND hold_id = $2 AND released_at IS NULL)
     UPDATE checkout_reservations SET released_at = NOW(), outcome = $3
      WHERE store_id = $1 AND hold_id = $2 AND released_at IS NULL`,
    [storeId, holdId, outcome]
  );
  return result.rowCount ?? 0;
}

/**
 * Find the hold a Stripe session was given.
 *
 * @param on - The pool or an open transaction.
 * @param storeId - The tenant.
 * @param sessionId - The Stripe Checkout Session id.
 * @returns The hold id, or null for a session from before holds existed.
 */
export async function findHoldForSession(
  on: Pick<typeof db, 'query'>,
  storeId: string,
  sessionId: string
): Promise<string | null> {
  const result = await on.query<{ hold_id: string }>(
    `SELECT hold_id FROM checkout_reservations
      WHERE store_id = $1 AND stripe_checkout_session_id = $2 LIMIT 1`,
    [storeId, sessionId]
  );
  return result.rows[0]?.hold_id ?? null;
}

/**
 * Give back the units of a checkout the shopper has abandoned for a new one.
 *
 * Without this, someone who presses Back on the payment page is told the last unit is gone, because
 * they are holding it. The old payment page is closed first and the units come back only if that
 * worked: while it can still be paid, they are still promised.
 *
 * @param storeId - The tenant.
 * @param holdId - The hold the shopper's browser remembers. Unguessable, so it is proof enough.
 * @param expireSession - Closes the Stripe session; rejects when it was already paid.
 * @returns True when the units are free again.
 */
export async function abandonHold(
  storeId: string,
  holdId: string,
  expireSession: (sessionId: string) => Promise<unknown>
): Promise<boolean> {
  const found = await db.query<{ stripe_checkout_session_id: string | null }>(
    `SELECT stripe_checkout_session_id FROM checkout_reservations
      WHERE store_id = $1 AND hold_id = $2 AND released_at IS NULL LIMIT 1`,
    [storeId, holdId]
  );
  const row = found.rows[0];
  // With no session recorded the first request may still be on its way to Stripe. It lapses.
  if (!row?.stripe_checkout_session_id) return false;

  try {
    await expireSession(row.stripe_checkout_session_id);
  } catch (error) {
    console.warn(
      'Could not close an abandoned checkout, so its stock stays held:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return false;
  }
  return (await releaseHold(db, storeId, holdId, 'cancelled')) > 0;
}

/**
 * Whether a value a browser sent has the shape of a hold id. Postgres refuses anything else outright.
 *
 * @param value - What was sent.
 * @returns True for a UUID.
 */
export function isHoldId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
