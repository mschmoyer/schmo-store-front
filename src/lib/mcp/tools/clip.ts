import { oneLine } from '../format';

/**
 * Clean and cut text from the store: product names, SKUs, carriers, the merchant's notes. Much of it is
 * imported from ShipStation or a supplier's page, so nobody at the store need have read it.
 *
 * Not for anything a shopper typed: that goes through `shopperText`, which also says whose words they are.
 *
 * @param text - As stored.
 * @param max - Longest to pass on.
 * @returns The text on one line, or null when there is none.
 */
export function clip(text: string | null | undefined, max = 200): string | null {
  return oneLine(text ?? '', max) || null;
}

/**
 * Clean and cut a SKU, which every product has.
 *
 * @param sku - As stored.
 * @returns The SKU on one line.
 */
export const clipSku = (sku: string): string => oneLine(sku, 100);
