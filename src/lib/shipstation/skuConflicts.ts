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
 * What a mismatch turned out to be, in the order of the table in `docs/shipstation-links.md`.
 *
 * `duplicate`: one SKU, several ShipStation products. `old_link`: linked to a product that now has another SKU.
 * `unlisted_link`: linked to one ShipStation no longer lists. `sku_mismatch`: one item under two SKUs, which
 * stops its stock. `crossed_link`: the link and the SKU name different items here.
 */
export type SkuWarningKind = 'duplicate' | 'old_link' | 'unlisted_link' | 'sku_mismatch' | 'crossed_link';

/** Letter case and stray spaces never tell two SKUs apart, as in `sameSku`. */
const keyOf = (sku: string): string => sku.trim().toLowerCase();

/** One item for the merchant to look at. */
export interface SkuWarning {
  kind: SkuWarningKind;
  /** The SKU here. */
  sku: string;
  /** A sentence naming the item and what is wrong. */
  message: string;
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
  return judgeConflicts(conflicts, records, complete).map((warning) => warning.message);
}

/**
 * Decide what each mismatch is.
 *
 * @param conflicts - What did not fit.
 * @param records - Every ShipStation product read so far.
 * @param complete - Whether that is the whole list. Without it, a product that was not seen may exist.
 * @returns One per item and kind of problem, in the order they came up.
 */
export function judgeConflicts(
  conflicts: readonly SkuConflict[],
  records: readonly CatalogueRecord[],
  complete: boolean
): SkuWarning[] {
  const skuById = new Map(records.map(({ id, sku }) => [id, sku]));
  const idsBySku = new Map<string, string[]>();
  for (const [id, sku] of skuById) {
    const ids = idsBySku.get(keyOf(sku));
    if (ids) ids.push(id);
    else idsBySku.set(keyOf(sku), [id]);
  }
  const warnings = new Map<string, SkuWarning>();

  const judge = (sku: string, linkId: string, linkedSkuIsTaken: boolean): void => {
    const key = keyOf(sku);
    const ids = idsBySku.get(key) ?? [];
    const linkedSku = skuById.get(linkId);

    if (ids.length > 1) {
      warnings.set(`duplicate:${key}`, {
        kind: 'duplicate',
        sku,
        message:
          `ShipStation has ${ids.length} products with SKU ${sku} (IDs ${ids.join(', ')}). ` +
          'Give each its own SKU there, or keep only one.'
      });
    }
    if (ids.includes(linkId)) return;

    if (ids.length > 0) {
      const target =
        linkedSku !== undefined
          ? `ShipStation's ${linkedSku} (ID ${linkId})`
          : complete
            ? `a product ShipStation no longer lists (ID ${linkId})`
            : `ShipStation ID ${linkId}`;
      warnings.set(`link:${key}`, {
        kind: linkedSku === undefined && complete ? 'unlisted_link' : 'old_link',
        sku,
        message:
          `${sku} here has an old link to ${target}. ShipStation's ${sku} is ID ${ids[0]}. ` +
          'Stock and orders go by SKU, so they are not affected.'
      });
    } else if (linkedSkuIsTaken) {
      warnings.set(`link:${key}`, {
        kind: 'crossed_link',
        sku,
        message:
          `ShipStation's ${linkedSku} was linked to ${sku} here, but ${linkedSku} is another item here. ` +
          'Check which is right.'
      });
    } else {
      warnings.set(`link:${key}`, {
        kind: 'sku_mismatch',
        sku,
        message:
          `${sku} here is ${linkedSku} in ShipStation, ` +
          (complete ? 'so its stock is not updating. Make them match.' : 'as far as it has been read.')
      });
    }
  };

  for (const { record, linkedSku, holder } of conflicts) {
    if (linkedSku !== null) judge(linkedSku, record.id, holder !== null);
    if (holder?.linkId) judge(holder.sku, holder.linkId, false);
  }
  return [...warnings.values()];
}
