/**
 * Claiming one use of a coupon.
 *
 * Pricing a cart only *reads* whether a coupon has uses left, so any number of checkouts could pass at
 * once and every one kept its discount. This is where a use is taken: under a lock on the coupon, in the
 * same transaction as the stock hold and under the same `hold_id`, so both end together.
 *
 * Opening a checkout costs nothing, so one address may hold only a couple of a limited coupon's uses at
 * once, and those checkouts are shorter. A customer is counted by `coupon_customer_key` (migration 053),
 * which sees through the spellings that reach one inbox.
 *
 * A use lapses with its hold. A payment reported after that is still written, over the limit if need be:
 * the shopper has already paid the discounted price.
 */

import type { PoolClient } from 'pg';

/**
 * How long a checkout with a coupon can be paid. Stripe's minimum is 30 minutes from when it hears; the
 * rest is time to reach it.
 */
export const COUPON_CHECKOUT_SECONDS = 35 * 60;

/** Unpaid checkouts one address may have open on a coupon with a total limit. */
export const MAX_OPEN_CLAIMS = 2;

/** What {@link claimCouponUse} needs. */
export interface CouponClaim {
  readonly couponId: string;
  /** Who a per-customer limit is counted against. */
  readonly email: string;
}

/** The coupon was used up between pricing the cart and claiming it. */
export class CouponUnavailableError extends Error {
  /** Read by the checkout page to drop the code and show the new total. */
  readonly code = 'COUPON_UNAVAILABLE';

  constructor(message: string) {
    super(message);
    this.name = 'CouponUnavailableError';
  }
}

/** A coupon's limits and its uses, promised ones included. */
interface Uses extends Record<string, unknown> {
  total: number;
  mine: number;
  open_here: number;
}

/**
 * Take one use of a coupon for a checkout.
 *
 * @param client - An open transaction. Lock products first: `createPaidOrder` takes them in that order.
 * @param storeId - The tenant.
 * @param holdId - The checkout's stock hold.
 * @param claim - The coupon and the shopper.
 * @param expiresAtSeconds - When the claim lapses, in epoch seconds.
 * @param address - The shopper's `clientKey`. Null when unknown.
 * @returns Nothing.
 * @throws {CouponUnavailableError} When no use is left for this shopper.
 */
export async function claimCouponUse(
  client: PoolClient,
  storeId: string,
  holdId: string,
  claim: CouponClaim,
  expiresAtSeconds: number,
  address: string | null
): Promise<void> {
  const locked = await client.query<{ usage_limit: number | null; per_customer: number | null }>(
    `SELECT usage_limit, usage_limit_per_customer AS per_customer
       FROM coupons WHERE id = $1 AND store_id = $2 AND is_active IS NOT FALSE FOR UPDATE`,
    [claim.couponId, storeId]
  );
  const coupon = locked.rows[0];
  if (!coupon) throw new CouponUnavailableError('That coupon is no longer active.');

  // A second statement on purpose: it sees what committed while this one waited for the lock.
  const { rows } = await client.query<Uses>(
    `SELECT (SELECT COALESCE(used_count, 0) FROM coupons WHERE id = $1 AND store_id = $2)
              + (SELECT count(*) FROM coupon_reservations r
                  WHERE r.coupon_id = $1 AND r.store_id = $2 AND r.released_at IS NULL
                    AND r.expires_at > now())::int AS total,
            (SELECT count(*) FROM coupon_usage u
              WHERE u.coupon_id = $1 AND u.store_id = $2
                AND coupon_customer_key(u.customer_email) = coupon_customer_key($3::text))::int
              + (SELECT count(*) FROM coupon_reservations r
                  WHERE r.coupon_id = $1 AND r.store_id = $2 AND r.released_at IS NULL
                    AND r.expires_at > now()
                    AND coupon_customer_key(r.customer_email) = coupon_customer_key($3::text))::int AS mine,
            (SELECT count(*) FROM coupon_reservations r
              WHERE r.coupon_id = $1 AND r.store_id = $2 AND r.released_at IS NULL
                AND r.expires_at > now() AND r.client_key = $4)::int AS open_here`,
    [claim.couponId, storeId, claim.email, address]
  );
  const uses = rows[0];

  if (coupon.usage_limit !== null && uses.total >= coupon.usage_limit) {
    throw new CouponUnavailableError('That coupon has been used up.');
  }
  if (coupon.per_customer !== null && uses.mine >= coupon.per_customer) {
    throw new CouponUnavailableError('You have already used that coupon as often as it allows.');
  }
  if (coupon.usage_limit !== null && uses.open_here >= MAX_OPEN_CLAIMS) {
    throw new CouponUnavailableError(
      'That coupon is in use in other checkouts from your network. Finish one of them, or try again in an hour.'
    );
  }

  await client.query(
    `INSERT INTO coupon_reservations (hold_id, store_id, coupon_id, customer_email, expires_at, client_key)
     VALUES ($1, $2, $3, $4, to_timestamp($5), $6)`,
    [holdId, storeId, claim.couponId, claim.email, expiresAtSeconds, address]
  );
}
