/**
 * Shared types for the billing and payments layer.
 */

/** A cart line as supplied by the browser. Only identity and quantity are trusted. */
export interface ClientCartItem {
  /** Product identity: a `products.id` UUID, a SKU, or a ShipStation product id. */
  readonly product_id: string | number;
  /**
   * The exact variant chosen. Needed once a product has options; a cart saved before it had any
   * omits it, and the shopper is asked rather than having one picked for them.
   */
  readonly variant_id?: string | null;
  /** Requested quantity. Coerced to a positive integer server-side. */
  readonly quantity: number;
}

/** A cart line after the server has re-priced it from the database. */
export interface PricedLineItem {
  /** Canonical `products.id`. */
  readonly productId: string;
  /** `product_variants.id`. Absent only on a snapshot priced before migration 047. */
  readonly variantId?: string | null;
  /** The variant's SKU: what gets picked and shipped. */
  readonly sku: string;
  /** The product's name. The choices are in `variantTitle`, not appended here. */
  readonly name: string;
  /** "Black / XL", or null when the product has no options. */
  readonly variantTitle?: string | null;
  /** The choices, by option name, as they read when priced. */
  readonly variantOptions?: readonly VariantChoice[];
  readonly weight?: number | null;
  readonly weightUnit?: string | null;
  readonly barcode?: string | null;
  /** Authoritative unit price in cents, read from the database. */
  readonly unitPriceCents: number;
  readonly quantity: number;
  /** `unitPriceCents * quantity`. */
  readonly lineTotalCents: number;
  readonly imageUrl: string | null;
  readonly categoryId: string | null;
  readonly requiresShipping: boolean;
}

/** One chosen option, such as Size: XL. */
export interface VariantChoice {
  readonly name: string;
  readonly value: string;
}

/** Why a requested cart line could not be honoured. */
export type CartLineRejectionReason =
  | 'not_found'
  | 'inactive'
  | 'out_of_stock'
  | 'insufficient_stock'
  | 'invalid_quantity'
  | 'choice_required'
  | 'variant_unavailable';

/** A cart line the server refused, with enough detail for the shopper to fix it. */
export interface RejectedLineItem {
  readonly requestedId: string;
  /** The variant the line named, so two sizes of one product can be told apart. */
  readonly variantId?: string | null;
  readonly reason: CartLineRejectionReason;
  readonly message: string;
  readonly available?: number;
}

/** Totals for a storefront order, all in integer cents. */
export interface CartTotals {
  readonly subtotalCents: number;
  readonly discountCents: number;
  readonly shippingCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

/** A validated storefront coupon plus the discount it produces for a specific cart. */
export interface AppliedCoupon {
  readonly couponId: string;
  readonly code: string;
  readonly description: string;
  readonly discountType: 'percentage' | 'fixed_amount';
  readonly discountValue: number;
  readonly discountCents: number;
}

/** Result of validating a coupon against a cart. */
export type CouponValidation =
  | { readonly valid: true; readonly coupon: AppliedCoupon }
  | { readonly valid: false; readonly error: string };

/** Contact and shipping details captured at checkout. */
export interface CheckoutCustomerDetails {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly phone: string;
}

/** A US shipping address captured at checkout. */
export interface CheckoutShippingAddress {
  readonly addressLine1: string;
  readonly addressLine2?: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country: string;
}

/** The complete, server-priced snapshot persisted to `checkout_sessions`. */
export interface PricedCart {
  /** Units left of each variant on the cart, by variant id. Null when it is not limited by stock. */
  stock: Record<string, number | null>;
  readonly items: PricedLineItem[];
  readonly rejected: RejectedLineItem[];
  readonly totals: CartTotals;
  readonly coupon: AppliedCoupon | null;
  readonly shippingMethod: string;
  readonly currency: string;
}
