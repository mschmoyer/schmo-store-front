/** SKUs made up for the merchant, by the variant editor and by an assistant adding a draft. */

/**
 * Make a SKU part out of a value.
 *
 * @param value - An option value.
 * @returns Upper case letters and digits joined by hyphens.
 */
export function skuPart(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .toUpperCase() || 'X'
  );
}

/**
 * Suggest a SKU no other row has.
 *
 * @param base - The SKU the product's variants grow from.
 * @param values - The combination's values.
 * @param taken - Lower-cased SKUs already used. The suggestion is added to it.
 * @returns For example `TEE-BLACK-XL`, numbered when that is taken.
 */
export function suggestSku(base: string, values: readonly string[], taken: Set<string>): string {
  const stem = [base.trim(), ...values.map(skuPart)].filter(Boolean).join('-').slice(0, 240);
  let sku = stem || 'SKU';
  for (let n = 2; taken.has(sku.toLowerCase()); n += 1) sku = `${stem}-${n}`;
  taken.add(sku.toLowerCase());
  return sku;
}
