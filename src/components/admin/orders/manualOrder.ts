/** What the Add order screen holds, and its three requests. */

import type { ManualOrderPreview } from '@/lib/billing/manual-orders/preview';
import type { ManualPaymentMethod, ShipStationHasIt } from '@/lib/billing/manual-orders/labels';
import type { SellableItem } from '@/lib/billing/manual-orders/search';
import { toCents } from '@/lib/billing/money';

/** One thing on the order. */
export interface OrderLineDraft {
  item: SellableItem;
  /** What is in the box, which can be empty while it is being typed. */
  quantity: number | string;
}

/** Everything entered so far. */
export interface ManualOrderDraft {
  lines: OrderLineDraft[];
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  emailShopper: boolean;
  delivery: 'ship' | 'pickup';
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  paymentMethod: ManualPaymentMethod | null;
  discount: number | string;
  shipping: number | string;
  tax: number | string;
  note: string;
}

/** An order nobody has started. How it was paid is left open, so it is answered rather than assumed. */
export const EMPTY_DRAFT: ManualOrderDraft = {
  lines: [],
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  emailShopper: false,
  delivery: 'ship',
  line1: '',
  line2: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'US',
  paymentMethod: null,
  discount: '',
  shipping: '',
  tax: '',
  note: '',
};

/**
 * Whether anything on the order has to reach the customer.
 *
 * @param draft - The order.
 * @returns True when it does, and before anything is picked.
 */
export function needsDelivery(draft: ManualOrderDraft): boolean {
  return draft.lines.length === 0 || draft.lines.some(({ item }) => item.requiresShipping);
}

/**
 * Whether the order goes to an address.
 *
 * @param draft - The order.
 * @returns True when an address is needed.
 */
export function goesToAddress(draft: ManualOrderDraft): boolean {
  return needsDelivery(draft) && draft.delivery === 'ship';
}

/**
 * Find what still has to be filled in. The server checks everything again, and settles prices and stock.
 *
 * @param draft - The order.
 * @returns The first problem, or null.
 */
export function draftProblem(draft: ManualOrderDraft): string | null {
  if (draft.lines.length === 0) return 'Add at least one product.';
  const unclear = draft.lines.find(({ quantity }) => !Number.isInteger(quantity) || Number(quantity) < 1);
  if (unclear) return `Enter how many of ${unclear.item.name} were sold.`;
  if (!draft.firstName.trim()) return 'Enter the customer’s first name.';
  if (goesToAddress(draft) && ![draft.line1, draft.city, draft.state, draft.postalCode].every((part) => part.trim())) {
    return 'Enter the full shipping address, or choose “Customer picks it up”.';
  }
  if (!draft.paymentMethod) return 'Choose how the customer paid.';
  return null;
}

/** The request for a price. Blank fields are left out, because a blank is not an answer. */
function toRequest(draft: ManualOrderDraft): Record<string, unknown> {
  const filled = (value: string): string | undefined => value.trim() || undefined;
  const cents = (value: number | string): number | undefined => (value === '' ? undefined : toCents(value));
  const ships = goesToAddress(draft);
  return {
    items: draft.lines.map(({ item, quantity }) => ({
      product_id: item.productId,
      variant_id: item.variantId,
      quantity: Number(quantity),
    })),
    customer: {
      first_name: draft.firstName,
      last_name: filled(draft.lastName),
      email: filled(draft.email),
      phone: filled(draft.phone),
    },
    ...(ships && {
      address: {
        line1: draft.line1,
        line2: filled(draft.line2),
        city: draft.city,
        state: draft.state,
        postal_code: draft.postalCode,
        country: filled(draft.country),
      },
      shipping_cents: cents(draft.shipping),
    }),
    pickup: (needsDelivery(draft) && draft.delivery === 'pickup') || undefined,
    payment_method: draft.paymentMethod,
    discount_cents: cents(draft.discount),
    tax_cents: cents(draft.tax),
    note: filled(draft.note),
    email_shopper: draft.emailShopper && draft.email.trim() !== '',
  };
}

/** Send one request, and give back its data or throw its reason. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/orders/${path}`, init).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error('We could not reach the server. Try again.');
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error ?? 'Something went wrong on our side. Try again.');
  }
  return payload.data as T;
}

const post = <T>(path: string, body: unknown = {}): Promise<T> =>
  request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/**
 * Search what the store has for sale.
 *
 * @param query - Words from a name, an option or a SKU.
 * @param signal - Aborts a search that has been overtaken.
 * @returns One result per option.
 */
export async function searchItems(query: string, signal: AbortSignal): Promise<SellableItem[]> {
  return (await request<{ items: SellableItem[] }>(`manual/products?q=${encodeURIComponent(query)}`, { signal })).items;
}

/**
 * Price an order. Adds nothing.
 *
 * @param draft - The order.
 * @returns What it comes to, kept for 15 minutes.
 */
export function priceOrder(draft: ManualOrderDraft): Promise<ManualOrderPreview> {
  return post('manual/preview', toRequest(draft));
}

/**
 * Add a priced order. Safe to repeat.
 *
 * @param quoteId - From {@link priceOrder}.
 * @returns The order.
 */
export function addOrder(quoteId: string): Promise<{ orderId: string; orderNumber: string }> {
  return post('manual', { quote_id: quoteId });
}

/** What cancelling did. */
export interface CancelOutcome {
  orderNumber: string;
  inShipStation: ShipStationHasIt;
  stockNotes: string[];
}

/**
 * Cancel an order added by hand. Safe to repeat.
 *
 * @param orderId - The order.
 * @returns What happened.
 */
export function cancelOrder(orderId: string): Promise<CancelOutcome> {
  return post(`${orderId}/cancel`);
}
