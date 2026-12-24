/**
 * One definition of "how many of this can a shopper actually buy".
 *
 * There were two, and they disagreed. The storefront was repointed at `inventory_levels` — the
 * ledger's projection, which subtracts units committed to orders already placed and units held back
 * as damaged or awaiting inspection, and ignores locations the merchant has closed or marked
 * unfulfillable. The cart and the checkout stock gate went on reading `inventory`, the table the
 * ShipStation sync mirrors into, keyed on SKU.
 *
 * Nothing built in migrations 027 through 038 — the ledger, locations, quarantine, holds, receiving
 * — writes `inventory`. So the payment gate was blind to all of it, in both directions: quarantine
 * twenty units and the shop correctly offers twenty-two while checkout would still sell forty-two;
 * receive a delivery and the units are visible on the shelf and unbuyable at the till.
 *
 * A shared SQL fragment rather than two careful copies, because two careful copies is what produced
 * the divergence. Anything that decides whether a shopper may have a unit builds its query from
 * here.
 *
 * Since migration 047 the unit is the variant. A product's figure is only ever a sum over its variants.
 */

/**
 * Units of one variant a shopper may buy right now, as a correlated scalar subquery.
 *
 * Counts only locations that can ship (a returns bay or a closed location holds real stock that
 * cannot be sold from), then takes off the units held by other shoppers' unfinished checkouts. A
 * hold stops counting the moment it expires, whether or not anything has cleaned it up.
 *
 * Can be negative when stock was oversold. Callers compare, they do not clamp.
 *
 * @param variantAlias - The alias the surrounding query gives `product_variants`.
 * @param ownHoldParam - Placeholder such as `$3` for a hold to ignore: the shopper's own.
 * @returns A SQL expression, never NULL. Contains no user input.
 */
export function sellableVariantStock(variantAlias = 'v', ownHoldParam?: `$${number}`): string {
  return `(COALESCE((
      SELECT SUM(l.available)
        FROM inventory_levels l
        JOIN inventory_locations loc ON loc.id = l.location_id AND loc.store_id = l.store_id
       WHERE l.variant_id = ${variantAlias}.id AND l.store_id = ${variantAlias}.store_id
         AND loc.is_fulfillable AND loc.is_active
    ), 0) - COALESCE((
      SELECT SUM(r.quantity)
        FROM checkout_reservations r
       WHERE r.variant_id = ${variantAlias}.id AND r.store_id = ${variantAlias}.store_id
         AND r.released_at IS NULL AND r.expires_at > NOW()
         ${ownHoldParam ? `AND r.hold_id IS DISTINCT FROM ${ownHoldParam}::uuid` : ''}
    ), 0))::int`;
}

/**
 * A lateral join summarising what a product has to sell across its active variants.
 *
 * Columns: `sellable` (units, sold-out variants counting as zero rather than cancelling others out),
 * `untracked` and `backorder` (some variant is), `has_options`, and `max_price`, the
 * dearest variant, which a "from" price needs. The cheapest is already on the product row.
 *
 * @param productAlias - The alias the surrounding query gives `products`.
 * @param lateralAlias - The alias to give this lateral.
 * @returns A SQL fragment for the `FROM` clause. Contains no user input.
 */
export function sellableProductLateral(productAlias = 'p', lateralAlias = 'lv'): string {
  return `LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(GREATEST(s.units, 0)) FILTER (WHERE s.track_inventory), 0)::int AS sellable,
           COALESCE(bool_or(NOT s.track_inventory), FALSE) AS untracked,
           COALESCE(bool_or(s.allow_backorder), FALSE) AS backorder,
           MAX(s.price) AS max_price,
           EXISTS (SELECT 1 FROM product_options o
                    WHERE o.product_id = ${productAlias}.id
                      AND o.store_id = ${productAlias}.store_id) AS has_options
      FROM (
        SELECT v.track_inventory, v.allow_backorder,
               CASE WHEN v.sale_price > 0 AND v.sale_price < v.base_price
                    THEN v.sale_price ELSE v.base_price END AS price,
               ${sellableVariantStock('v')} AS units
          FROM product_variants v
         WHERE v.product_id = ${productAlias}.id AND v.store_id = ${productAlias}.store_id
           AND v.is_active
      ) s
  ) ${lateralAlias} ON TRUE`;
}
