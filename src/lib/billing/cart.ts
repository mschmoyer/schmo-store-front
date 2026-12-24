/**
 * Database-backed cart re-pricing and stock validation for storefront checkout (flow B).
 *
 * The browser sends product identities and quantities. Everything else - price, name, SKU, image,
 * category, shippability, stock - is read from the database here. A client-supplied `price` field
 * is ignored entirely; it never reaches {@link computeCartTotals}.
 */

import { sellableVariantStock } from '@/lib/inventory/sellable';
import { db } from '@/lib/database/connection';
import { computeCartTotals, normalizeQuantity } from './cart-pricing';
import { validateCouponForCart } from './coupons';
import { toCents } from './money';
import type {
  ClientCartItem,
  PricedCart,
  PricedLineItem,
  RejectedLineItem,
  VariantChoice,
} from './types';

/** What the shopper named, before settling which variant it is. */
interface ProductRow extends Record<string, unknown> {
  id: string;
  sku: string;
  name: string;
  shipstation_product_id: string | null;
  has_options: boolean;
}

/** A variant that a cart line could be, with everything needed to price it. */
interface VariantRow extends Record<string, unknown> {
  id: string;
  product_id: string;
  sku: string;
  name: string;
  override_name: string | null;
  base_price: string | number;
  sale_price: string | number | null;
  override_price: string | number | null;
  image_url: string | null;
  category_id: string | null;
  requires_shipping: boolean | null;
  is_active: boolean | null;
  track_inventory: boolean | null;
  allow_backorder: boolean | null;
  weight: string | number | null;
  weight_unit: string | null;
  barcode: string | null;
  choices: VariantChoice[] | null;
  available: number;
}

/**
 * Effective selling price for a product, in cents.
 *
 * Precedence matches the storefront product API: merchant override, then sale price, then base
 * price.
 *
 * @param row - The product row.
 * @returns Unit price in cents.
 */
export function resolveUnitPriceCents(row: {
  override_price?: string | number | null;
  sale_price?: string | number | null;
  base_price?: string | number | null;
}): number {
  const override = toCents(row.override_price ?? null);
  if (override > 0) return override;

  const sale = toCents(row.sale_price ?? null);
  if (sale > 0) return sale;

  return toCents(row.base_price ?? null);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Look up the products a cart names.
 *
 * Cart entries may carry a `products.id` UUID, a SKU, or a ShipStation product id - the storefront
 * product API returns `shipstation_product_id || id` as `product_id` - so all three are matched. A
 * SKU may be any variant's.
 *
 * @param storeId - The store the cart belongs to.
 * @param identifiers - Raw identifiers from the client cart.
 * @returns Product rows for the store.
 */
async function loadProducts(storeId: string, identifiers: string[]): Promise<ProductRow[]> {
  if (identifiers.length === 0) return [];
  const result = await db.query<ProductRow>(
    `SELECT p.id, p.sku, p.name, p.shipstation_product_id,
            EXISTS (SELECT 1 FROM product_options o
                     WHERE o.product_id = p.id AND o.store_id = p.store_id) AS has_options
       FROM products p
      WHERE p.store_id = $1
        AND (p.id = ANY($2::uuid[])
             OR lower(p.sku) = ANY($4::text[])
             OR p.shipstation_product_id = ANY($3::text[])
             OR p.id IN (SELECT v.product_id FROM product_variants v
                          WHERE v.store_id = $1 AND lower(v.sku) = ANY($4::text[])))`,
    [
      storeId,
      identifiers.filter((value) => UUID.test(value)),
      identifiers.filter((value) => !UUID.test(value)),
      identifiers.map((value) => value.toLowerCase()),
    ]
  );
  return result.rows;
}

/**
 * Load every variant a cart line could mean: those it names, those whose SKU it names, and the only
 * variant of a product that has no options.
 *
 * @param storeId - The store the cart belongs to.
 * @param variantIds - Variants the cart names.
 * @param skus - Identifiers that may be a variant's SKU.
 * @param productIds - Products named without a variant.
 * @param ownHoldId - A stock hold to ignore because it is this shopper's.
 * @returns Variant rows. Every one belongs to `storeId`.
 */
async function loadVariants(
  storeId: string,
  variantIds: string[],
  skus: string[],
  productIds: string[],
  ownHoldId: string | null
): Promise<VariantRow[]> {
  const result = await db.query<VariantRow>(
    `SELECT v.id, v.product_id, v.sku, p.name, p.override_name, v.base_price, v.sale_price,
            p.override_price, p.category_id, v.requires_shipping,
            (v.is_active AND p.is_active) AS is_active, v.track_inventory, v.allow_backorder,
            v.weight, v.weight_unit, v.barcode,
            COALESCE('/api/media/' || v.image_media_id, p.featured_image_url) AS image_url,
            (SELECT json_agg(json_build_object('name', o.name, 'value', ov.value) ORDER BY o.position)
               FROM variant_option_values vov
               JOIN product_options o ON o.id = vov.option_id
               JOIN product_option_values ov ON ov.id = vov.value_id
              WHERE vov.variant_id = v.id AND vov.store_id = v.store_id) AS choices,
            ${sellableVariantStock('v', '$5')} AS available
       FROM product_variants v
       JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
      WHERE v.store_id = $1
        AND (v.id = ANY($2::uuid[])
             OR lower(v.sku) = ANY($3::text[])
             OR (v.product_id = ANY($4::uuid[])
                 AND NOT EXISTS (SELECT 1 FROM product_options o
                                  WHERE o.product_id = p.id AND o.store_id = p.store_id)))`,
    [storeId, variantIds, skus.map((sku) => sku.toLowerCase()), productIds, ownHoldId]
  );
  return result.rows;
}

/**
 * Name a variant the way a shopper would.
 *
 * @param row - The variant.
 * @returns For example `T-Shirt (Black / XL)`, or just the product's name when it has no options.
 */
function variantLabel(row: VariantRow): string {
  const name = row.override_name || row.name;
  return row.choices?.length
    ? `${name} (${row.choices.map((choice) => choice.value).join(' / ')})`
    : name;
}

/** Options for {@link repriceCart}. */
export interface RepriceCartOptions {
  readonly storeId: string;
  readonly items: readonly ClientCartItem[];
  readonly couponCode?: string | null;
  readonly shippingMethod?: string | null;
  readonly destination?: { state?: string; postalCode?: string; country?: string };
  readonly currency?: string;
  /** The shopper's own stock hold, so units they are already holding do not read as gone. */
  readonly ownHoldId?: string | null;
}

/**
 * Re-price a cart from the database and compute every total.
 *
 * @param options - Store, client cart, optional coupon code, shipping method and destination.
 * @returns A {@link PricedCart}. Lines that cannot be honoured appear in `rejected`, not `items`.
 */
export async function repriceCart(options: RepriceCartOptions): Promise<PricedCart> {
  const identifiers = options.items.map((item) => String(item.product_id));
  const products = await loadProducts(options.storeId, identifiers);

  const byIdentifier = new Map<string, ProductRow>();
  for (const row of products) {
    byIdentifier.set(row.id.toLowerCase(), row);
    byIdentifier.set(row.sku.toLowerCase(), row);
    if (row.shipstation_product_id) {
      byIdentifier.set(row.shipstation_product_id.toLowerCase(), row);
    }
  }

  const variantIds = options.items
    .map((item) => item.variant_id ?? '')
    .filter((value) => UUID.test(value));
  const variants = products.length
    ? await loadVariants(
        options.storeId,
        variantIds,
        identifiers.filter((value) => !UUID.test(value)),
        products.map((product) => product.id),
        options.ownHoldId ?? null
      )
    : [];
  const variantById = new Map(variants.map((row) => [row.id.toLowerCase(), row]));
  const variantBySku = new Map(variants.map((row) => [row.sku.toLowerCase(), row]));
  for (const row of variants) {
    const owner = products.find((product) => product.id === row.product_id);
    if (owner) byIdentifier.set(row.sku.toLowerCase(), owner);
  }

  const items: PricedLineItem[] = [];
  const rejected: RejectedLineItem[] = [];
  // Collapse duplicate cart lines for the same variant before checking stock. Two sizes of one
  // product are two lines.
  const quantities = new Map<string, number>();

  for (const clientItem of options.items) {
    const requestedId = String(clientItem.product_id);
    const variantId = clientItem.variant_id || null;
    const quantity = normalizeQuantity(clientItem.quantity);
    const reject = (reason: RejectedLineItem['reason'], message: string): void => {
      rejected.push({ requestedId, variantId, reason, message });
    };

    if (quantity === 0) {
      reject('invalid_quantity', 'Quantity must be a whole number of at least 1.');
      continue;
    }

    const product = byIdentifier.get(requestedId.toLowerCase());
    if (!product) {
      reject('not_found', 'This item is no longer available in this store.');
      continue;
    }

    // Never guess. A named variant must be this product's; an unnamed one is only settled when
    // there is nothing to choose between, or when the line was identified by the variant's own SKU.
    let row: VariantRow | undefined;
    if (variantId) {
      row = variantById.get(variantId.toLowerCase());
      if (!row || row.product_id !== product.id) {
        reject('variant_unavailable', `That option of ${product.name} is no longer available.`);
        continue;
      }
    } else if (product.has_options) {
      row = UUID.test(requestedId) ? undefined : variantBySku.get(requestedId.toLowerCase());
      // The product's own SKU column repeats its first variant's, so it does not prove a choice.
      if (!row || requestedId.toLowerCase() === product.sku.toLowerCase()) {
        reject('choice_required', `Choose the options you want for ${product.name}.`);
        continue;
      }
    } else {
      row = variants.find((variant) => variant.product_id === product.id);
      if (!row) {
        reject('not_found', 'This item is no longer available in this store.');
        continue;
      }
    }

    if (row.is_active === false) {
      reject('inactive', `${variantLabel(row)} is no longer for sale.`);
      continue;
    }

    quantities.set(row.id, (quantities.get(row.id) ?? 0) + quantity);
  }

  const stock: PricedCart['stock'] = {};
  for (const [variantId, quantity] of quantities) {
    const row = variants.find((variant) => variant.id === variantId);
    if (!row) continue;

    const available = Number(row.available) || 0;
    const label = variantLabel(row);
    const limited = row.track_inventory !== false && row.allow_backorder !== true;
    stock[variantId] = limited ? Math.max(available, 0) : null;

    if (limited && quantity > available) {
      rejected.push({
        requestedId: row.product_id,
        variantId,
        reason: available <= 0 ? 'out_of_stock' : 'insufficient_stock',
        message:
          available <= 0 ? `${label} is out of stock.` : `Only ${available} of ${label} left in stock.`,
        available: Math.max(available, 0),
      });
      continue;
    }

    // Zero is a legitimate price. `base_price` is `NOT NULL`, so a value of 0 is a deliberate "this
    // is free", not a missing price, and a giveaway must reach checkout like any other line. Only a
    // negative price is nonsense, and that is what this rejects.
    const unitPriceCents = resolveUnitPriceCents(row);
    if (unitPriceCents < 0) {
      rejected.push({
        requestedId: row.product_id,
        variantId,
        reason: 'inactive',
        message: `${label} is not priced for sale.`,
      });
      continue;
    }

    const choices = row.choices ?? [];
    items.push({
      productId: row.product_id,
      variantId,
      sku: row.sku,
      name: row.override_name || row.name,
      variantTitle: choices.length > 0 ? choices.map((choice) => choice.value).join(' / ') : null,
      variantOptions: choices,
      unitPriceCents,
      quantity,
      lineTotalCents: unitPriceCents * quantity,
      imageUrl: row.image_url,
      categoryId: row.category_id,
      requiresShipping: row.requires_shipping !== false,
      weight: row.weight === null ? null : Number(row.weight),
      weightUnit: row.weight_unit,
      barcode: row.barcode,
    });
  }

  const subtotalCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);

  let coupon = null as PricedCart['coupon'];
  if (options.couponCode && items.length > 0) {
    const validation = await validateCouponForCart(
      options.storeId,
      options.couponCode,
      items,
      subtotalCents
    );
    if (validation.valid) {
      coupon = validation.coupon;
    }
  }

  const totals = computeCartTotals({
    items,
    coupon,
    shippingMethod: options.shippingMethod,
    destination: options.destination,
  });

  return {
    items,
    rejected,
    stock,
    totals,
    coupon,
    shippingMethod: options.shippingMethod ?? 'standard',
    currency: (options.currency ?? 'USD').toUpperCase(),
  };
}
