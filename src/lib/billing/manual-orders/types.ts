/** Shapes shared by previewing, adding and cancelling a manual order. */

import type { CartTotals, CheckoutCustomerDetails, CheckoutShippingAddress, PricedLineItem } from '../types';
import type { ManualPaymentMethod } from './labels';

/** Who is adding or cancelling, settled by the caller from a session or a connection. */
export interface ManualOrderAuthor {
  readonly storeId: string;
  readonly userId: string;
  /** The connected app it came through, or null for the admin. */
  readonly connection: { readonly id: string; readonly name: string } | null;
}

/** How the customer gets it. `pickup` and `none` are also what `orders.shipping_method` holds. */
export type ManualDelivery =
  | { readonly kind: 'ship'; readonly address: CheckoutShippingAddress }
  | { readonly kind: 'pickup' }
  | { readonly kind: 'none' };

/** An order as priced, kept until it is written or lapses. */
export interface PricedManualOrder {
  readonly items: readonly PricedLineItem[];
  readonly totals: CartTotals;
  readonly currency: string;
  readonly customer: CheckoutCustomerDetails;
  readonly delivery: ManualDelivery;
  readonly paymentMethod: ManualPaymentMethod;
  readonly note: string | null;
  readonly emailsShopper: boolean;
}

/** Why it could not be done. The message is written for the merchant, and says what to do. */
export class ManualOrderError extends Error {
  override readonly name = 'ManualOrderError';

  /**
   * @param message - What went wrong, in words to read out.
   * @param reason - `invalid`: fix what was entered. `not_found`: no such quote or order here. `conflict`: things
   *   have moved on since.
   */
  constructor(
    message: string,
    readonly reason: 'invalid' | 'not_found' | 'conflict'
  ) {
    super(message);
  }
}
