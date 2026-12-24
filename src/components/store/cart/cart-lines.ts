/**
 * What makes one cart line different from another, and which stock hold belongs to this browser.
 */

/** Where the checkout remembers the units it is holding. */
const HOLD_KEY = 'checkoutHold';

/**
 * Identify a cart line. Two sizes of one shirt are two lines.
 *
 * @param productId - The product.
 * @param variantId - The chosen variant, or null for a product without options.
 * @returns A key unique within a cart.
 */
export function cartLineKey(productId: string, variantId: string | null | undefined): string {
  return variantId ? `${productId}:${variantId}` : productId;
}

/**
 * The hold this shopper's last checkout attempt placed.
 *
 * Without it, a shopper who takes the last one, reaches the payment page and presses Back would be
 * told it has sold out, by themselves.
 *
 * @param storeId - The store being shopped.
 * @returns The hold id, or null.
 */
export function readHold(storeId: string): string | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(HOLD_KEY) ?? 'null') as {
      storeId?: string;
      holdId?: string;
    } | null;
    return saved?.storeId === storeId && typeof saved.holdId === 'string' ? saved.holdId : null;
  } catch {
    return null;
  }
}

/**
 * Remember, or with null forget, this shopper's hold.
 *
 * @param storeId - The store being shopped.
 * @param holdId - From the checkout session response.
 * @returns Nothing.
 */
export function rememberHold(storeId: string, holdId: string | null): void {
  try {
    if (holdId) window.localStorage.setItem(HOLD_KEY, JSON.stringify({ storeId, holdId }));
    else window.localStorage.removeItem(HOLD_KEY);
  } catch {
    // Storage may be full or blocked. The hold still lapses on its own.
  }
}
