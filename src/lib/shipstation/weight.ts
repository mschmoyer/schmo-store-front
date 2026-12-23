/**
 * Weight conversion between ShipStation's units and ours.
 *
 * Products store `lb | oz | g | kg`; the V2 API speaks `pound | ounce | gram | kilogram`.
 */

/** A weight as the V2 API writes it. */
export interface ShipStationWeight {
  value?: number | null;
  unit?: string | null;
}

/** ShipStation unit → `products.weight_unit`. */
const STORED_UNITS: Record<string, string> = { pound: 'lb', ounce: 'oz', gram: 'g', kilogram: 'kg' };

/** Ounces in one of each stored unit. */
const OUNCES_PER: Record<string, number> = { lb: 16, oz: 1, g: 0.0352739619, kg: 35.2739619 };

/**
 * Read an upstream weight into the columns a product stores.
 *
 * @param weight - `weight` from a ShipStation product.
 * @returns The value and unit, or null. ShipStation reports "none on file" as zero, which must not
 *   overwrite a weight the merchant typed here.
 */
export function toStoredWeight(
  weight: ShipStationWeight | null | undefined
): { value: number; unit: string } | null {
  const value = Number(weight?.value);
  const unit = STORED_UNITS[weight?.unit?.toLowerCase() ?? ''];
  return Number.isFinite(value) && value > 0 && unit ? { value, unit } : null;
}

/**
 * Convert a stored product weight to ounces.
 *
 * @param value - `products.weight`; `pg` returns numerics as strings.
 * @param unit - `products.weight_unit`.
 * @returns Ounces, or null when there is no usable weight.
 */
export function toOunces(value: string | number | null, unit: string | null): number | null {
  const amount = Number(value);
  const factor = OUNCES_PER[(unit ?? 'lb').toLowerCase()];
  return Number.isFinite(amount) && amount > 0 && factor ? amount * factor : null;
}
