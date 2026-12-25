/** Words for a manual order, for the server and the browser. Kept apart from the schemas so a page does not load them. */

/** How the customer paid the merchant, outside RebelShops. Stored on `orders.payment_method`. */
export const MANUAL_PAYMENT_METHODS = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  card_elsewhere: 'Card, taken elsewhere',
  invoice: 'Invoice',
  other: 'Other',
} as const;

/** One way of having been paid. */
export type ManualPaymentMethod = keyof typeof MANUAL_PAYMENT_METHODS;

/** `orders.payment_provider` for money that never passed through RebelShops. */
export const EXTERNAL_PAYMENT = 'external';

/** What `orders.shipping_method` says for an order that never becomes a parcel. */
export const NO_PARCEL = {
  pickup: { label: 'Picked up in person', finish: 'Mark as picked up' },
  none: { label: 'Nothing to ship', finish: 'Mark as done' },
} as const;

/** Whether ShipStation has an order: it does not, it does, or a send failed that may still have arrived. */
export type ShipStationHasIt = 'no' | 'yes' | 'maybe';

/**
 * Say whether ShipStation has an order, from what its sends recorded.
 *
 * @param order - The order's row.
 * @returns `maybe` after any failed send: ShipStation can take an order and its answer be lost.
 */
export function shipStationHasIt(order: {
  shipstation_shipment_id: string | null;
  fulfillment_sync_attempts: number | null;
}): ShipStationHasIt {
  if (order.shipstation_shipment_id) return 'yes';
  return order.fulfillment_sync_attempts ? 'maybe' : 'no';
}

/** An item whose count in ShipStation only the merchant can lower. */
export interface StockToLower {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
}

/**
 * Read an order's shipping method as one that never becomes a parcel.
 *
 * @param shippingMethod - `orders.shipping_method`.
 * @returns Its words, or null for an order that ships.
 */
export function noParcel(shippingMethod: string | null): (typeof NO_PARCEL)[keyof typeof NO_PARCEL] | null {
  return shippingMethod === 'pickup' || shippingMethod === 'none' ? NO_PARCEL[shippingMethod] : null;
}
