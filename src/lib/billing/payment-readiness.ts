/**
 * Whether a store may take a shopper's money.
 *
 * Checkout used to fall back to charging RebelShops' own Stripe account when a store had not
 * connected one, so the platform collected money that belonged to the merchant. The quote and the
 * session route both ask here so the button and the server cannot disagree.
 */

import type { PaymentAccountRecord } from './payment-accounts';

/** The part of a payment account that decides whether it can be charged. */
export type ChargeableAccount = Pick<PaymentAccountRecord, 'chargesEnabled' | 'stripeAccountId'>;

/** A store that can be charged for, or the reason it cannot. */
export type PaymentReadiness<T extends ChargeableAccount> =
  | { readonly ready: true; readonly account: T }
  | { readonly ready: false; readonly code: 'STRIPE_NOT_CONFIGURED' | 'PAYMENTS_NOT_CONNECTED' };

/**
 * Decide whether a paid checkout may proceed. There is no platform-direct fallback.
 *
 * @param stripeConfigured - Whether this deployment has Stripe keys.
 * @param account - The store's connected account, if any.
 * @returns The account to settle to, or why payment is refused.
 */
export function resolvePaymentReadiness<T extends ChargeableAccount>(
  stripeConfigured: boolean,
  account: T | null
): PaymentReadiness<T> {
  if (!stripeConfigured) return { ready: false, code: 'STRIPE_NOT_CONFIGURED' };
  if (!account?.chargesEnabled || !account.stripeAccountId) {
    return { ready: false, code: 'PAYMENTS_NOT_CONNECTED' };
  }
  return { ready: true, account };
}
