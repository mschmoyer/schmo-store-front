/**
 * What happens to a storefront when its owner stops paying: it stays up for a grace period, then
 * goes offline until they pay. Admin and billing are never closed, or they could not fix it.
 *
 * Never subscribing is not lapsing. A store whose owner has no subscription history is untouched.
 *
 * No imports from the database or Stripe, so client components can quote the same number.
 */

import { PLATFORM_DISCOUNT_GRACE_DAYS } from './coupon-windows';

/** Days a storefront stays up after payment stops. The same promise the coupon alerts make. */
export const BILLING_GRACE_DAYS = PLATFORM_DISCOUNT_GRACE_DAYS;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** `incomplete*` is absent: a first payment that never went through is not a customer who left. */
const LAPSED_STATUSES: ReadonlySet<string> = new Set(['past_due', 'unpaid', 'paused', 'canceled']);

/** Statuses with nothing left in Stripe to pay or resume, so a new subscription cannot double up. */
const FINISHED_STATUSES: ReadonlySet<string> = new Set([
  'canceled',
  'incomplete',
  'incomplete_expired',
]);

/** A lapse as the admin describes it. */
export interface BillingLapse {
  /** ISO-8601. When the storefront goes, or went, offline. */
  readonly offlineAt: string;
  /** Whether that moment has passed. */
  readonly offline: boolean;
}

/**
 * Whether a subscription status means the merchant has stopped paying.
 *
 * @param status - The Stripe subscription status.
 * @returns `true` when the grace clock should be running.
 */
export function isLapsedStatus(status: string): boolean {
  return LAPSED_STATUSES.has(status);
}

/**
 * Whether a merchant whose subscription has this status may start another one.
 *
 * @param status - The Stripe subscription status.
 * @returns `false` while the existing one can still charge them.
 */
export function canStartNewSubscription(status: string): boolean {
  return FINISHED_STATUSES.has(status);
}

/**
 * Describe a lapse for the merchant.
 *
 * @param lapsedAt - When payment stopped, or `null` in good standing.
 * @param now - Current time; injectable for tests.
 * @returns The lapse, or `null` when there is none.
 */
export function describeLapse(lapsedAt: Date | null, now: Date = new Date()): BillingLapse | null {
  if (!lapsedAt) return null;
  const offlineAt = new Date(lapsedAt.getTime() + BILLING_GRACE_DAYS * MS_PER_DAY);
  return { offlineAt: offlineAt.toISOString(), offline: offlineAt.getTime() <= now.getTime() };
}

/**
 * SQL that is true for a store whose owner's grace period has run out.
 *
 * Judged across all the owner's subscriptions: a returning merchant has an old canceled row beside
 * the new active one, and the old row must not keep their store dark.
 *
 * @param stores - How the query refers to the `stores` table.
 * @returns A boolean SQL expression.
 */
export function storeSuspendedSql(stores: 'stores' | 's'): string {
  return `EXISTS (
    SELECT 1 FROM subscriptions sub
     WHERE sub.owner_id = ${stores}.owner_id
    HAVING BOOL_OR(sub.status IN ('active', 'trialing')) IS NOT TRUE
       AND MAX(sub.lapsed_at) <= NOW() - INTERVAL '${BILLING_GRACE_DAYS} days'
  )`;
}
