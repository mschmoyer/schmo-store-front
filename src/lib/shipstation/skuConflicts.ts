/**
 * Saying what is wrong when a ShipStation product and an item here do not match.
 *
 * One out-of-date link looks like two problems: the record it points at has another SKU, and the
 * record with the right SKU looks like a duplicate. Telling that apart from a SKU that really is used
 * twice takes the whole product list, so the sync only notes what it saw and this decides afterwards.
 *
 * Nothing here changes a link. Moving one frees the record it pointed at, and the next sync would
 * import that as a new product.
 */

import { sameSku } from '@/lib/catalog/variants';

/** A product as ShipStation lists it. */
export interface CatalogueRecord {
  id: string;
  sku: string;
}

/** A ShipStation record that was left alone because it did not fit what is stored here. */
export interface SkuConflict {
  record: CatalogueRecord;
  /** The SKU here that is linked to the record, when it is not the record's SKU. */
  linkedSku: string | null;
  /** The item here with the record's SKU, when it is not linked to the record. */
  holder: { sku: string; linkId: string | null } | null;
}

/**
 * Turn what a sync noted into one sentence per item for the merchant.
 *
 * @param conflicts - What did not fit.
 * @param records - Every ShipStation product read so far.
 * @param complete - Whether that is the whole list. Without it, a product that was not seen may exist.
 * @returns The warnings, in the order they came up.
 */
export function describeConflicts(
  conflicts: readonly SkuConflict[],
  records: readonly CatalogueRecord[],
  complete: boolean
): string[] {
  const skuById = new Map(records.map(({ id, sku }) => [id, sku]));
  const warnings = new Map<string, string>();

  const judge = (sku: string, linkId: string, linkedSkuIsTaken: boolean): void => {
    const key = sku.trim().toLowerCase();
    const ids = [...skuById].filter(([, theirs]) => sameSku(theirs, sku)).map(([id]) => id);
    const linkedSku = skuById.get(linkId);

    if (ids.length > 1) {
      warnings.set(
        `duplicate:${key}`,
        `ShipStation has ${ids.length} products with SKU ${sku} (IDs ${ids.join(', ')}). ` +
          'Give each its own SKU there, or keep only one.'
      );
    }
    if (ids.includes(linkId)) return;

    if (ids.length > 0) {
      const target =
        linkedSku !== undefined
          ? `ShipStation's ${linkedSku} (ID ${linkId})`
          : complete
            ? `a product ShipStation no longer lists (ID ${linkId})`
            : `ShipStation ID ${linkId}`;
      warnings.set(
        `link:${key}`,
        `${sku} here has an old link to ${target}. ShipStation's ${sku} is ID ${ids[0]}. ` +
          'Stock and orders go by SKU, so they are not affected.'
      );
    } else if (linkedSkuIsTaken) {
      warnings.set(
        `link:${key}`,
        `ShipStation's ${linkedSku} was linked to ${sku} here, but ${linkedSku} is another item here. ` +
          'Check which is right.'
      );
    } else {
      warnings.set(
        `link:${key}`,
        `${sku} here is ${linkedSku} in ShipStation, ` +
          (complete ? 'so its stock is not updating. Make them match.' : 'as far as it has been read.')
      );
    }
  };

  for (const { record, linkedSku, holder } of conflicts) {
    if (linkedSku !== null) judge(linkedSku, record.id, holder !== null);
    if (holder?.linkId) judge(holder.sku, holder.linkId, false);
  }
  return [...warnings.values()];
}
