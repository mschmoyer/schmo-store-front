/**
 * Page-at-a-time ShipStation sync operations.
 *
 * The old design was "one HTTP request loops every page and every row": ~100 sequential API calls
 * and 15,000-20,000 sequential DB round trips for a 5,000-product account, inside a single
 * serverless invocation with no `maxDuration` and no checkpoint (audit P1-2). It could not finish,
 * and when it died the merchant learned nothing about how far it got.
 *
 * Here each function does exactly **one page**: fetch it, write it in one transaction, report
 * whether another page exists. The caller (`syncOrchestrator`) turns that into a chain of
 * `job_queue` rows, so no single invocation can exceed a platform limit and a crash costs one page
 * rather than the whole catalogue.
 *
 * Every network call goes through {@link shipStationFetch}, which is what makes rate-limit handling
 * uniform: a 429 on the inventory page and a 429 on the product page now behave identically
 * (P1-1), and both are retried rather than either aborting the run or silently truncating it.
 */

import type { PoolClient } from 'pg';
import { db } from '@/lib/database/connection';
import { sameSku } from '@/lib/catalog/variants';
import { enqueueOrderEmail } from '@/lib/email/order-emails';
import { isDeadImage } from '@/lib/media/references';
import { shipStationFetch, type ShipStationFetchOptions } from './client';
import type { ShipStationCredential } from './credential';
import { describeConflicts, type CatalogueRecord, type SkuConflict } from './skuConflicts';
import { toStoredWeight, type ShipStationWeight } from './weight';

/** Result of syncing a single page. */
export interface PageSyncResult {
  /** Rows read from ShipStation on this page. */
  processed: number;
  /** Rows inserted locally. */
  added: number;
  /** Rows updated locally. */
  updated: number;
  /** True when another page should be fetched. */
  hasMore: boolean;
  /** Where the next page starts, for the collections that page by cursor. Pass it back. */
  cursor?: string;
  /** What did not match, a sentence per item, judged from this page alone. Nothing failed. */
  warnings?: string[];
  /** The same before judging, for a caller that reads every page. */
  catalogue?: { records: CatalogueRecord[]; conflicts: SkuConflict[] };
}

/** The paging part of a V2 list response. */
interface ListLinks {
  links?: { next?: { href?: string } | null };
}

/**
 * Query string for one page of an inventory collection.
 *
 * These three page by cursor and ignore `page`, answering page 1 every time. Counting pages
 * therefore re-read the first hundred rows forever and never saw the rest.
 *
 * @param cursor - From the previous page; absent for the first.
 * @returns The query string.
 */
function cursorQuery(cursor: string | undefined): string {
  return cursor ? `cursor=${encodeURIComponent(cursor)}` : `limit=${PAGE_SIZE}`;
}

/**
 * Read the next page's cursor out of a response.
 *
 * @param body - A list response.
 * @returns The paging half of a {@link PageSyncResult}.
 */
export function nextPage(body: ListLinks): { hasMore: boolean; cursor?: string } {
  const href = body.links?.next?.href;
  const cursor = href ? new URL(href, 'https://api.shipstation.com').searchParams.get('cursor') : null;
  return cursor ? { hasMore: true, cursor } : { hasMore: false };
}

/** Sync operations the orchestrator knows how to chain. */
export type SyncOperation =
  | 'warehouses'
  | 'products'
  | 'inventory'
  | 'inventory-warehouses'
  | 'inventory-locations'
  | 'shipments';

/** Operations that page; `warehouses` returns everything in one call. */
export const PAGED_OPERATIONS: readonly SyncOperation[] = [
  'products',
  'inventory',
  'inventory-warehouses',
  'inventory-locations',
  'shipments'
];

/**
 * All operations the scheduled sync runs, in dependency order.
 *
 * `products` comes before `inventory` so stock levels land on rows that already exist.
 */
export const SYNC_OPERATIONS: readonly SyncOperation[] = [
  'warehouses',
  'inventory-warehouses',
  'inventory-locations',
  'products',
  'inventory',
  'shipments'
];

/**
 * Message shown when `/v2/products` 404s.
 *
 * Audit P0-5: this endpoint appears nowhere in `docs/shipstation-api-openapi.yaml`. We still call
 * it, because some ShipStation accounts do expose it and it is the only catalogue source the
 * product has — but when it is absent the merchant deserves to be told exactly that, rather than
 * being handed a bare 404 or, as before, a whole sync run that dies at page 1.
 */
export const PRODUCTS_ENDPOINT_UNAVAILABLE =
  'ShipStation returned 404 for /v2/products. This account does not expose a product catalogue ' +
  'endpoint on the V2 API (it is not part of the published V2 contract). Warehouses and inventory ' +
  'still sync; product names, descriptions and images must come from another source.';

/** How many records we ask ShipStation for per page. */
export const PAGE_SIZE = 100;

/** Shared network options threaded through from the caller, for testability. */
export type SyncNetworkOptions = Pick<
  ShipStationFetchOptions,
  'fetchImpl' | 'sleepImpl' | 'randomImpl' | 'maxAttempts' | 'baseDelayMs' | 'timeoutMs'
>;

/** A ShipStation warehouse address block. */
interface ShipStationAddress {
  address_line1?: string;
  address_line2?: string;
  address_line3?: string;
  city_locality?: string;
  state_province?: string;
  postal_code?: string;
  country_code?: string;
  address_residential_indicator?: string;
  phone?: string;
}

/** A ShipStation warehouse. */
interface ShipStationWarehouse {
  warehouse_id: string;
  name?: string;
  company_name?: string;
  email?: string;
  is_default?: boolean;
  instructions?: string;
  origin_address?: ShipStationAddress;
  return_address?: ShipStationAddress;
}

/** A ShipStation inventory level. */
interface ShipStationInventoryLevel {
  sku: string;
  available?: number;
  on_hand?: number;
  allocated?: number;
}

/** A ShipStation inventory warehouse. */
interface ShipStationInventoryWarehouse {
  inventory_warehouse_id: string;
  name?: string;
}

/** A ShipStation inventory location. */
interface ShipStationInventoryLocation {
  inventory_location_id: string;
  inventory_warehouse_id?: string;
  name?: string;
}

/**
 * Sync every ShipStation warehouse into `shipfroms`.
 *
 * `GET /v2/warehouses` is not paginated in the contract, so this is a single call and always
 * reports `hasMore: false`.
 *
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID that owns the rows.
 * @param network - Injected network primitives, for tests.
 * @returns Counts for this page.
 * @throws {Error} When ShipStation refuses the call after retries.
 */
export async function syncWarehousesPage(
  credential: ShipStationCredential,
  storeId: string,
  network: SyncNetworkOptions = {}
): Promise<PageSyncResult> {
  const response = await shipStationFetch<{ warehouses?: ShipStationWarehouse[] }>(
    '/v2/warehouses',
    { credential, operation: 'list warehouses', ...network }
  );

  if (!response.ok) {
    throw new Error(response.error);
  }

  const warehouses = response.data.warehouses ?? [];

  const counts = await db.transaction(async (client) => {
    let added = 0;
    let updated = 0;

    for (const warehouse of warehouses) {
      const wasUpdated = await upsertWarehouse(client, storeId, warehouse);
      if (wasUpdated) {
        updated++;
      } else {
        added++;
      }
    }

    return { added, updated };
  });

  return {
    processed: warehouses.length,
    added: counts.added,
    updated: counts.updated,
    hasMore: false
  };
}

/**
 * Upsert one warehouse row.
 *
 * @param client - Transaction client.
 * @param storeId - Owning store.
 * @param warehouse - ShipStation warehouse.
 * @returns True when an existing row was updated.
 */
async function upsertWarehouse(
  client: PoolClient,
  storeId: string,
  warehouse: ShipStationWarehouse
): Promise<boolean> {
  const origin = warehouse.origin_address ?? {};
  const returnAddress = warehouse.return_address ?? {};

  const result = await client.query(
    `INSERT INTO shipfroms (
       store_id, warehouse_id, name, company_name, phone, email, is_default,
       origin_address_line1, origin_address_line2, origin_address_line3,
       origin_city_locality, origin_state_province, origin_postal_code,
       origin_country_code, origin_residential_indicator,
       return_address_line1, return_address_line2, return_address_line3,
       return_city_locality, return_state_province, return_postal_code,
       return_country_code, return_residential_indicator,
       instructions, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
       $16, $17, $18, $19, $20, $21, $22, $23, $24, NOW(), NOW()
     )
     ON CONFLICT (store_id, warehouse_id) DO UPDATE SET
       name = EXCLUDED.name,
       company_name = EXCLUDED.company_name,
       phone = EXCLUDED.phone,
       email = EXCLUDED.email,
       is_default = EXCLUDED.is_default,
       origin_address_line1 = EXCLUDED.origin_address_line1,
       origin_address_line2 = EXCLUDED.origin_address_line2,
       origin_address_line3 = EXCLUDED.origin_address_line3,
       origin_city_locality = EXCLUDED.origin_city_locality,
       origin_state_province = EXCLUDED.origin_state_province,
       origin_postal_code = EXCLUDED.origin_postal_code,
       origin_country_code = EXCLUDED.origin_country_code,
       origin_residential_indicator = EXCLUDED.origin_residential_indicator,
       return_address_line1 = EXCLUDED.return_address_line1,
       return_address_line2 = EXCLUDED.return_address_line2,
       return_address_line3 = EXCLUDED.return_address_line3,
       return_city_locality = EXCLUDED.return_city_locality,
       return_state_province = EXCLUDED.return_state_province,
       return_postal_code = EXCLUDED.return_postal_code,
       return_country_code = EXCLUDED.return_country_code,
       return_residential_indicator = EXCLUDED.return_residential_indicator,
       instructions = EXCLUDED.instructions,
       updated_at = NOW()
     RETURNING (xmax <> 0) AS was_update`,
    [
      storeId,
      warehouse.warehouse_id,
      warehouse.name ?? null,
      warehouse.company_name ?? null,
      origin.phone ?? '',
      warehouse.email ?? null,
      warehouse.is_default ?? false,
      origin.address_line1 ?? null,
      origin.address_line2 ?? null,
      origin.address_line3 ?? null,
      origin.city_locality ?? null,
      origin.state_province ?? null,
      origin.postal_code ?? null,
      origin.country_code ?? null,
      origin.address_residential_indicator ?? null,
      returnAddress.address_line1 ?? null,
      returnAddress.address_line2 ?? null,
      returnAddress.address_line3 ?? null,
      returnAddress.city_locality ?? null,
      returnAddress.state_province ?? null,
      returnAddress.postal_code ?? null,
      returnAddress.country_code ?? null,
      returnAddress.address_residential_indicator ?? null,
      warehouse.instructions ?? null
    ]
  );

  return Boolean(result.rows[0]?.was_update);
}

/**
 * Read a store's on-hand counts, to tell later whether one changed.
 *
 * @param storeId - Store UUID.
 * @returns Units per variant, across every location.
 */
async function readOnHand(storeId: string): Promise<Map<string, number>> {
  const { rows } = await db.query<{ variant_id: string; on_hand: number }>(
    `SELECT variant_id, SUM(on_hand)::int AS on_hand FROM inventory_levels WHERE store_id = $1 GROUP BY variant_id`,
    [storeId]
  );
  return new Map(rows.map((row) => [row.variant_id, row.on_hand]));
}

/**
 * SQL: a sale ShipStation has not been told about. Expects `orders o`.
 *
 * Its counts still include these units, so taking them as they are puts sold stock back on the shelf.
 * Held orders count too: they are waiting on the merchant, but the shopper has paid.
 */
const UNSENT_ORDER_SQL = `(
  o.status IN ('pending', 'processing')
  AND o.payment_status IN ('paid', 'partially_refunded')
  AND o.fulfillment_sync_status <> 'pushed'
  AND o.shipstation_shipment_id IS NULL
)`;

/**
 * List a store's unsent orders before asking ShipStation for counts. One sent while it answers may be
 * missing from the answer, so it goes on counting as unsent until the next sync.
 *
 * @param storeId - Store UUID.
 * @returns Order ids.
 */
async function readUnsentOrders(storeId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT o.id FROM orders o WHERE o.store_id = $1 AND ${UNSENT_ORDER_SQL}`,
    [storeId]
  );
  return rows.map((row) => row.id);
}

/**
 * Sync one page of `GET /v2/inventory` into `inventory` and `products.stock_quantity`.
 *
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID.
 * @param page - 1-based page number.
 * @param network - Injected network primitives, for tests.
 * @param cursor - From the previous page's result.
 * @returns Counts for this page.
 * @throws {Error} When ShipStation refuses the call after retries.
 */
export async function syncInventoryPage(
  credential: ShipStationCredential,
  storeId: string,
  page: number,
  network: SyncNetworkOptions = {},
  cursor?: string
): Promise<PageSyncResult> {
  const [before, unsentOrders] = await Promise.all([readOnHand(storeId), readUnsentOrders(storeId)]);
  const response = await shipStationFetch<ListLinks & { inventory?: ShipStationInventoryLevel[] }>(
    `/v2/inventory?${cursorQuery(cursor)}`,
    { credential, operation: `list inventory page ${page}`, ...network }
  );

  if (!response.ok) {
    // Fail loud, always. The previous code treated a non-OK inventory response as "no more pages",
    // which turned a rate limit into silently wrong stock counts.
    throw new Error(response.error);
  }

  const levels = response.data.inventory ?? [];

  const counts = await db.transaction(async (client) => {
    let added = 0;
    let updated = 0;

    // Every product on the page before anything is written, in the order checkout takes them. Locked one by one
    // in ShipStation's order, a sync and an order could each hold what the other needs, and one would fail.
    await client.query(
      `SELECT 1 FROM products
        WHERE store_id = $1 AND id IN (
          SELECT product_id FROM product_variants
           WHERE store_id = $1 AND lower(sku) IN (SELECT lower(sku) FROM unnest($2::text[]) AS page(sku)))
        ORDER BY id FOR UPDATE`,
      [storeId, levels.flatMap((level) => level.sku ?? [])]
    );

    for (const level of levels) {
      if (!level.sku) {
        continue;
      }

      const result = await client.query(
        `INSERT INTO inventory (id, store_id, sku, available, on_hand, allocated, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, NOW(), NOW())
         ON CONFLICT (store_id, sku) WHERE warehouse_id IS NULL DO UPDATE SET
           available = EXCLUDED.available,
           on_hand = EXCLUDED.on_hand,
           allocated = EXCLUDED.allocated,
           updated_at = NOW()
         RETURNING (xmax <> 0) AS was_update`,
        [storeId, level.sku, level.available ?? 0, level.on_hand ?? 0, level.allocated ?? 0]
      );

      if (result.rows[0]?.was_update) {
        updated++;
      } else {
        added++;
      }

      /*
       * RECONCILING STOCK, RATHER THAN OVERWRITING IT.
       *
       * This used to be `UPDATE products SET stock_quantity = level.available`, which was wrong
       * twice over.
       *
       * ShipStation's `available` is already net of its own allocation, while `stock_quantity`
       * means *on hand* everywhere else in this codebase — the order trigger subtracts from it as
       * on-hand, a receipt adds to it as on-hand. Assigning one to the other subtracted allocation
       * a second time, so stock read low and reorder recommendations over-bought.
       *
       * And a blind overwrite left no trace. It was the single largest source of stock movement in
       * the system and the only one that wrote nothing to the ledger, so a merchant's manual
       * adjustment simply vanished at the next sync with nothing to explain it.
       *
       * On-hand is now reconciled against ShipStation's own `on_hand` through a `sync_correction`
       * movement, which records the drift instead of hiding it. Allocation lands in `committed`,
       * the column that means what ShipStation means by it, so `available` — a generated column —
       * comes out right without anything computing it twice.
       */
      // By variant: every size and colour has its own SKU, and a product without options has one
      // variant carrying its SKU. Locked again in case the SKU has moved here since the page's were.
      const owner = await client.query<{ variant_id: string; product_id: string }>(
        `SELECT v.id AS variant_id, v.product_id
           FROM product_variants v
           JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
          WHERE lower(v.sku) = lower($1) AND v.store_id = $2
            FOR UPDATE OF p`,
        [level.sku, storeId]
      );

      const { variant_id: variantId, product_id: productId } = owner.rows[0] ?? {};
      if (!productId || !variantId) {
        /* A SKU ShipStation holds that this store does not carry. Not an error — the catalogue
         * sync may not have run yet, or the merchant may not list everything they warehouse. */
        continue;
      }

      const locationId = await resolveDefaultLocationId(client, storeId);

      /*
       * The comparison is against the product's total across every location, not the default
       * location's balance.
       *
       * ShipStation reports one on-hand figure per SKU for the whole account. This compared it
       * against a single location's balance and posted the difference as an authoritative-looking
       * `sync_correction`, so every unit a merchant had moved to a second location was invented
       * again on the next pass. Reproduced: 77 at Main plus 40 at Back Room, ShipStation correctly
       * reporting 117, produced a +40 correction and a total of 157.
       *
       * This was unreachable until multi-location became real, which is exactly why it is being
       * fixed in the same breath as building it.
       *
       * The correction still lands at the default location, because ShipStation does not tell us
       * which of our locations the units are in — `shipstation_warehouse_id` is never populated on
       * `inventory_locations`, so there is no mapping to reason with. Landing the whole drift on
       * one location is a known approximation and is stated in the movement's own note rather than
       * left for someone to infer.
       */
      const current = await client.query<{ on_hand: number; unsent: number }>(
        `SELECT (SELECT COALESCE(SUM(on_hand), 0) FROM inventory_levels
                  WHERE store_id = $1 AND variant_id = $2)::int AS on_hand,
                (SELECT COALESCE(-SUM(t.delta), 0)
                   FROM orders o
                   JOIN order_items i ON i.order_id = o.id
                   JOIN inventory_transactions t
                     ON t.reference_type = 'order_item' AND t.reference_id = i.id AND t.reason = 'sale'
                  WHERE o.store_id = $1 AND t.store_id = $1 AND t.variant_id = $2
                    AND (${UNSENT_ORDER_SQL}
                         OR (o.id = ANY($3::uuid[]) AND o.status <> 'cancelled')))::int AS unsent`,
        [storeId, variantId, unsentOrders]
      );

      /* The default location's row is what the correction is posted against, so it is the row that
       * has to be locked. */
      await client.query(
        `SELECT 1 FROM inventory_levels
          WHERE store_id = $1 AND variant_id = $2 AND location_id = $3
          FOR UPDATE`,
        [storeId, variantId, locationId]
      );

      const reportedOnHand = level.on_hand ?? level.available ?? 0;
      const drift = reportedOnHand - (current.rows[0]?.on_hand ?? 0);

      // Something sold or arrived while ShipStation was answering, so its figures are already old. Posting
      // the difference would put sold units back on the shelf, and its allocation belongs with its count.
      // Leave both alone; the next sync compares again.
      if ((before.get(variantId) ?? 0) !== (current.rows[0]?.on_hand ?? 0)) continue;

      if (drift !== 0) {
        await client.query(
          `SELECT post_inventory_movement($1, $2, $3, 'sync_correction'::inventory_reason,
                                          $4, 'sync', NULL, NULL, $5, NULL, $6)`,
          [
            storeId,
            productId,
            drift,
            locationId,
            `ShipStation reported ${reportedOnHand} on hand across the account; our balance across `
              + `all locations was ${current.rows[0]?.on_hand ?? 0}. Difference applied here, `
              + `because ShipStation does not say which location its units are in.`,
            variantId
          ]
        );
      }

      /*
       * Allocation is a fact about ShipStation's open orders, not a movement of stock, so it is
       * assigned rather than posted.
       *
       * Units in orders it has not been sent are added: its count still has them, and nothing else says
       * they are spoken for. Once the order is sent, they arrive in its own allocation instead.
       *
       * It is account-wide, like the on-hand figure, so it is cleared from every other location
       * before being set here. Without that, moving stock to a second location left a stale
       * `committed` behind on the old one and the store counted the same allocation twice.
       */
      await client.query(
        `UPDATE inventory_levels SET committed = 0, updated_at = NOW()
          WHERE store_id = $1 AND variant_id = $2 AND location_id <> $3 AND committed <> 0`,
        [storeId, variantId, locationId]
      );
      await client.query(
        `INSERT INTO inventory_levels (store_id, product_id, variant_id, location_id, committed)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (store_id, variant_id, location_id)
         DO UPDATE SET committed = EXCLUDED.committed, updated_at = NOW()`,
        [storeId, productId, variantId, locationId, Math.max(0, level.allocated ?? 0) + (current.rows[0]?.unsent ?? 0)]
      );
    }

    return { added, updated };
  });

  return {
    processed: levels.length,
    added: counts.added,
    updated: counts.updated,
    ...nextPage(response.data)
  };
}

/**
 * Sync one page of `GET /v2/inventory_warehouses`.
 *
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID.
 * @param page - 1-based page number.
 * @param network - Injected network primitives, for tests.
 * @param cursor - From the previous page's result.
 * @returns Counts for this page.
 * @throws {Error} When ShipStation refuses the call after retries.
 */
export async function syncInventoryWarehousesPage(
  credential: ShipStationCredential,
  storeId: string,
  page: number,
  network: SyncNetworkOptions = {},
  cursor?: string
): Promise<PageSyncResult> {
  const response = await shipStationFetch<ListLinks & {
    inventory_warehouses?: ShipStationInventoryWarehouse[];
  }>(`/v2/inventory_warehouses?${cursorQuery(cursor)}`, {
    credential,
    operation: `list inventory warehouses page ${page}`,
    ...network
  });

  if (!response.ok) {
    throw new Error(response.error);
  }

  const rows = response.data.inventory_warehouses ?? [];

  const counts = await db.transaction(async (client) => {
    let added = 0;
    let updated = 0;

    for (const row of rows) {
      const result = await client.query(
        `INSERT INTO shipstation_inventory_warehouses
           (store_id, inventory_warehouse_id, name, created_at, updated_at)
         VALUES ($1, $2, $3, NOW(), NOW())
         ON CONFLICT (store_id, inventory_warehouse_id) DO UPDATE SET
           name = EXCLUDED.name,
           updated_at = NOW()
         RETURNING (xmax <> 0) AS was_update`,
        [storeId, row.inventory_warehouse_id, row.name ?? null]
      );

      if (result.rows[0]?.was_update) {
        updated++;
      } else {
        added++;
      }
    }

    return { added, updated };
  });

  return {
    processed: rows.length,
    added: counts.added,
    updated: counts.updated,
    ...nextPage(response.data)
  };
}

/**
 * Sync one page of `GET /v2/inventory_locations`.
 *
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID.
 * @param page - 1-based page number.
 * @param network - Injected network primitives, for tests.
 * @param cursor - From the previous page's result.
 * @returns Counts for this page.
 * @throws {Error} When ShipStation refuses the call after retries.
 */
export async function syncInventoryLocationsPage(
  credential: ShipStationCredential,
  storeId: string,
  page: number,
  network: SyncNetworkOptions = {},
  cursor?: string
): Promise<PageSyncResult> {
  const response = await shipStationFetch<ListLinks & {
    inventory_locations?: ShipStationInventoryLocation[];
  }>(`/v2/inventory_locations?${cursorQuery(cursor)}`, {
    credential,
    operation: `list inventory locations page ${page}`,
    ...network
  });

  if (!response.ok) {
    throw new Error(response.error);
  }

  const rows = response.data.inventory_locations ?? [];

  const counts = await db.transaction(async (client) => {
    let added = 0;
    let updated = 0;

    for (const row of rows) {
      const result = await client.query(
        `INSERT INTO shipstation_inventory_locations
           (store_id, inventory_location_id, inventory_warehouse_id, name, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())
         ON CONFLICT (store_id, inventory_location_id) DO UPDATE SET
           inventory_warehouse_id = EXCLUDED.inventory_warehouse_id,
           name = EXCLUDED.name,
           updated_at = NOW()
         RETURNING (xmax <> 0) AS was_update`,
        [storeId, row.inventory_location_id, row.inventory_warehouse_id ?? null, row.name ?? null]
      );

      if (result.rows[0]?.was_update) {
        updated++;
      } else {
        added++;
      }
    }

    return { added, updated };
  });

  return {
    processed: rows.length,
    added: counts.added,
    updated: counts.updated,
    ...nextPage(response.data)
  };
}

/** A ShipStation catalogue product, as the (undocumented) `/v2/products` feed returns it. */
interface ShipStationProduct {
  /** An integer on the wire and text in our tables. Convert before comparing: `'1' === 1` is false. */
  product_id: number | string;
  sku?: string;
  name?: string;
  description?: string;
  /** Sell price. This is the field the catalogue actually populates. */
  price?: { amount?: number };
  /**
   * Declared customs value. Optional and, on accounts that ship domestically, usually null — which
   * is why reading `base_price` from it alone imported every product at 0.00.
   */
  customs_value?: { amount?: number };
  thumbnail_url?: string;
  weight?: ShipStationWeight | null;
  active?: boolean;
  product_category?: { name?: string };
  category?: string;
}

/**
 * Resolve a category id, memoised for the duration of a page.
 *
 * The old sync did a lookup-or-create round trip for *every* product with no caching (P1-2). A
 * per-page map collapses that to one round trip per distinct category.
 *
 * @param client - Transaction client.
 * @param storeId - Owning store.
 * @param name - Category name from ShipStation.
 * @param cache - Map reused across the page.
 * @returns The category UUID.
 */
/**
 * Find the store's default stock location, caching the lookup for the duration of a sync page.
 *
 * Every store has one — migration 030 creates it by trigger on store insert — so a missing result
 * is a genuine fault rather than a case to handle gracefully.
 *
 * @param client - The open transaction the sync page is running in.
 * @param storeId - The tenant.
 * @returns The default location's id.
 */
const defaultLocationCache = new Map<string, string>();

async function resolveDefaultLocationId(
  client: PoolClient,
  storeId: string
): Promise<string> {
  const cached = defaultLocationCache.get(storeId);
  if (cached) return cached;

  const result = await client.query<{ id: string }>(
    'SELECT id FROM inventory_locations WHERE store_id = $1 AND is_default LIMIT 1',
    [storeId]
  );

  const id = result.rows[0]?.id;
  if (!id) {
    throw new Error(`Store ${storeId} has no default inventory location`);
  }

  defaultLocationCache.set(storeId, id);
  return id;
}

async function resolveCategoryId(
  client: PoolClient,
  storeId: string,
  name: string,
  cache: Map<string, string>
): Promise<string> {
  const clean = name.trim() || 'Other';
  const cached = cache.get(clean);
  if (cached) {
    return cached;
  }

  const existing = await client.query<{ id: string }>(
    'SELECT id FROM categories WHERE name = $1 AND store_id = $2 LIMIT 1',
    [clean, storeId]
  );

  let id = existing.rows[0]?.id;
  if (!id) {
    const created = await client.query<{ id: string }>(
      `INSERT INTO categories (id, store_id, name, slug, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, NOW(), NOW())
       RETURNING id`,
      [storeId, clean, clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')]
    );
    id = created.rows[0].id;
  }

  cache.set(clean, id);
  return id;
}

/** What became of a ShipStation record: no variant here, linked, or left alone as a contradiction. */
export type VariantLink = { outcome: 'none' | 'linked' } | { outcome: 'check'; conflict: SkuConflict };

/**
 * Match a ShipStation product to a variant of a product that has options.
 *
 * Only the link and a missing weight are written. The name, price and picture of a variant are the
 * merchant's: ShipStation holds one row per size and has nothing to say about how they are sold.
 *
 * Stock and orders go by SKU, so the SKU is what has to agree. Where the id and the SKU disagree
 * nothing is changed, because guessing means shipping the wrong item, and the merchant is told.
 *
 * @param client - Transaction client.
 * @param storeId - Owning store.
 * @param shipStationId - ShipStation's product id, or null when the record has none.
 * @param sku - ShipStation's SKU.
 * @param weight - ShipStation's weight, if any.
 * @returns What happened, with what disagreed when the record was left alone.
 */
export async function linkVariant(
  client: PoolClient,
  storeId: string,
  shipStationId: string | null,
  sku: string,
  weight: ShipStationWeight | null | undefined
): Promise<VariantLink> {
  // Includes products without options, whose one variant mirrors their SKU: the record's SKU may
  // belong to one of those while its id is linked to a size.
  const { rows } = await client.query<{
    id: string;
    sku: string;
    shipstation_product_id: string | null;
    has_options: boolean;
  }>(
    `SELECT v.id, v.sku, v.shipstation_product_id,
            EXISTS (SELECT 1 FROM product_options o
                     WHERE o.product_id = v.product_id AND o.store_id = v.store_id) AS has_options
       FROM product_variants v
      WHERE v.store_id = $1 AND (v.shipstation_product_id = $2::text OR lower(v.sku) = lower($3))`,
    [storeId, shipStationId, sku]
  );
  if (!rows.some((row) => row.has_options)) return { outcome: 'none' };

  const holder = rows.find((row) => sameSku(row.sku, sku));
  if (shipStationId !== null && holder?.shipstation_product_id !== shipStationId) {
    const linked = rows.find(
      (row) => row.has_options && row !== holder && row.shipstation_product_id === shipStationId
    );
    if (linked || holder?.shipstation_product_id) {
      return {
        outcome: 'check',
        conflict: {
          record: { id: shipStationId, sku },
          linkedSku: linked?.sku ?? null,
          holder: holder ? { sku: holder.sku, linkId: holder.shipstation_product_id } : null
        }
      };
    }
  }
  if (!holder?.has_options) return { outcome: 'none' };

  const stored = toStoredWeight(weight);
  await client.query(
    `UPDATE product_variants
        SET shipstation_product_id = COALESCE($3::text, shipstation_product_id),
            weight = COALESCE(weight, $4::numeric),
            weight_unit = CASE WHEN weight IS NULL AND $4::numeric IS NOT NULL
                               THEN $5::text ELSE weight_unit END,
            updated_at = NOW()
      WHERE id = $1 AND store_id = $2
        AND (shipstation_product_id IS DISTINCT FROM COALESCE($3::text, shipstation_product_id)
             OR (weight IS NULL AND $4::numeric IS NOT NULL))`,
    [holder.id, storeId, shipStationId, stored?.value ?? null, stored?.unit ?? 'lb']
  );
  return { outcome: 'linked' };
}

/**
 * Sync one page of the ShipStation product catalogue.
 *
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID.
 * @param page - 1-based page number.
 * @param network - Injected network primitives, for tests.
 * @returns Counts for this page.
 * @throws {Error} When ShipStation refuses the call after retries. A 404 raises
 *   {@link PRODUCTS_ENDPOINT_UNAVAILABLE} so the merchant sees an explanation, not a status code.
 */
export async function syncProductsPage(
  credential: ShipStationCredential,
  storeId: string,
  page: number,
  network: SyncNetworkOptions = {}
): Promise<PageSyncResult> {
  const response = await shipStationFetch<{ products?: ShipStationProduct[] }>(
    `/v2/products?page=${page}&page_size=${PAGE_SIZE}`,
    { credential, operation: `list products page ${page}`, ...network }
  );

  if (!response.ok) {
    throw new Error(response.status === 404 ? PRODUCTS_ENDPOINT_UNAVAILABLE : response.error);
  }

  const products = (response.data.products ?? []).map((product) => {
    const id = String(product.product_id);
    return { ...product, product_id: id, sku: product.sku?.trim() || id };
  });
  const records = products.map(({ product_id: id, sku }) => ({ id, sku }));
  const hasMore = products.length === PAGE_SIZE;

  const counts = await db.transaction(async (client) => {
    const categoryCache = new Map<string, string>();
    let added = 0;
    let updated = 0;
    let deadImages = 0;
    const conflicts: SkuConflict[] = [];

    for (const product of products) {
      const { sku } = product;

      // A size or colour of something already here. Importing it would make a second product
      // competing for the variant's SKU.
      const link = await linkVariant(client, storeId, product.product_id, sku, product.weight);
      if (link.outcome === 'check') {
        conflicts.push(link.conflict);
        continue;
      }
      if (link.outcome === 'linked') {
        updated++;
        continue;
      }

      const categoryId = await resolveCategoryId(
        client,
        storeId,
        product.product_category?.name ?? product.category ?? 'Other',
        categoryCache
      );

      const weight = toStoredWeight(product.weight);
      const baseSlug = sku.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

      // A product the merchant made here first has no ShipStation id. Link it by SKU, or the insert
      // below collides with it and takes the whole page down.
      await client.query(
        `UPDATE products SET shipstation_product_id = $2
          WHERE store_id = $1 AND lower(sku) = lower($3) AND shipstation_product_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM products WHERE store_id = $1 AND shipstation_product_id = $2)`,
        [storeId, product.product_id, sku]
      );

      // ShipStation allows two products to share a SKU; a store here does not. The first one linked
      // keeps it, and the other is reported rather than allowed to abort the page.
      const near = await client.query<{ sku: string; slug: string; link: string | null }>(
        `SELECT sku, slug, shipstation_product_id AS link FROM products
          WHERE store_id = $1
            AND (lower(sku) = lower($3) OR slug = $4 OR shipstation_product_id = $2)`,
        [storeId, product.product_id, sku, baseSlug]
      );
      const others = near.rows.filter((row) => row.link !== product.product_id);
      const holder = others.find((row) => sameSku(row.sku, sku));
      if (holder) {
        conflicts.push({
          record: { id: product.product_id, sku },
          linkedSku: near.rows.find((row) => row.link === product.product_id)?.sku ?? null,
          holder: { sku: holder.sku, linkId: holder.link }
        });
        continue;
      }
      // "A 1" and "A-1" are different SKUs that make the same slug.
      const slug = others.some((row) => row.slug === baseSlug) ? `${baseSlug}-${product.product_id}` : baseSlug;

      /*
       * FIELD OWNERSHIP.
       *
       * This upsert used to overwrite `name`, `short_description`, `base_price`,
       * `featured_image_url`, `is_active` and `category_id` on every pass. All six are editable in
       * the admin, so a merchant's afternoon of product copy and pricing was reverted at the top of
       * the next hour, silently, with nothing to show it had happened.
       *
       * Each is now conditional on `field_locks` — the columns the merchant has edited. A field
       * they have never touched still tracks upstream, which is what makes the integration useful
       * on the first import and when a warehouse corrects a name. A field they own stays theirs.
       *
       * `status` is not in this list at all. Whether a product is published is a merchandising
       * decision with no upstream equivalent; ShipStation's `active` flag seeds it on insert and is
       * never allowed to republish something a merchant took down.
       *
       * The conflict target is `(store_id, shipstation_product_id)`. It used to be the bare
       * product id, which was globally unique, so two merchants whose ShipStation accounts emitted
       * the same id could not both import it — the second was skipped with no error and no count.
       * The index is partial, so the target must repeat its predicate; without it Postgres refuses
       * the statement and no product ever syncs.
       */
      // A link to one of our own images that has been deleted. The product keeps the image it has.
      const deadImage = await isDeadImage(client, product.thumbnail_url);
      if (deadImage) deadImages++;

      const result = await client.query(
        `INSERT INTO products (
           id, store_id, shipstation_product_id, sku, name, slug, short_description,
           base_price, featured_image_url, is_active, category_id, weight, weight_unit,
           created_at, updated_at
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
           $11::numeric, COALESCE($12::text, 'lb'), NOW(), NOW()
         )
         ON CONFLICT (store_id, shipstation_product_id)
           WHERE shipstation_product_id IS NOT NULL DO UPDATE SET
           sku = CASE WHEN 'sku' = ANY(products.field_locks)
                      THEN products.sku ELSE EXCLUDED.sku END,
           name = CASE WHEN 'name' = ANY(products.field_locks)
                       THEN products.name ELSE EXCLUDED.name END,
           short_description = CASE WHEN 'short_description' = ANY(products.field_locks)
                                    THEN products.short_description
                                    ELSE EXCLUDED.short_description END,
           base_price = CASE WHEN 'base_price' = ANY(products.field_locks)
                             THEN products.base_price ELSE EXCLUDED.base_price END,
           featured_image_url = CASE WHEN 'featured_image_url' = ANY(products.field_locks) OR $13::boolean
                                     THEN products.featured_image_url
                                     ELSE EXCLUDED.featured_image_url END,
           category_id = CASE WHEN 'category_id' = ANY(products.field_locks)
                              THEN products.category_id ELSE EXCLUDED.category_id END,
           weight = CASE WHEN 'weight' = ANY(products.field_locks) OR $11::numeric IS NULL
                         THEN products.weight ELSE EXCLUDED.weight END,
           weight_unit = CASE WHEN 'weight' = ANY(products.field_locks) OR $11::numeric IS NULL
                              THEN products.weight_unit ELSE EXCLUDED.weight_unit END,
           updated_at = NOW()
         WHERE products.store_id = $1
         RETURNING (xmax <> 0) AS was_update, products.sku`,
        [
          storeId,
          product.product_id,
          sku,
          product.name ?? sku,
          slug,
          product.description ?? null,
          product.price?.amount ?? product.customs_value?.amount ?? 0,
          deadImage ? null : (product.thumbnail_url ?? null),
          product.active !== false,
          categoryId,
          weight?.value ?? null,
          weight?.unit ?? null,
          deadImage
        ]
      );

      // The `WHERE products.store_id = $1` guard means a product_id owned by another tenant
      // updates nothing rather than being silently stolen.
      if (result.rows.length === 0) {
        continue;
      }

      // The merchant owns this product's SKU, so the upsert kept it.
      if (!sameSku(result.rows[0].sku, sku)) {
        conflicts.push({
          record: { id: product.product_id, sku },
          linkedSku: result.rows[0].sku,
          holder: null
        });
      }

      if (result.rows[0]?.was_update) {
        updated++;
      } else {
        added++;
      }
    }

    const warnings = describeConflicts(conflicts, records, page === 1 && !hasMore);
    if (warnings.length > 0) {
      console.warn(
        `ShipStation products page ${page} for store ${storeId}: ${warnings.length} to check. ` +
          warnings.slice(0, 10).join(' ')
      );
    }

    if (deadImages > 0) {
      console.warn(
        `ShipStation products page ${page} for store ${storeId}: ignored ${deadImages} links to deleted images`
      );
    }

    return { added, updated, warnings, conflicts };
  });

  return {
    processed: products.length,
    added: counts.added,
    updated: counts.updated,
    hasMore,
    warnings: counts.warnings,
    catalogue: { records, conflicts: counts.conflicts }
  };
}

/** How far back a tracking sync looks. Bounded by when the parcel shipped, not when it was ordered. */
const SHIPMENT_LOOKBACK_DAYS = 30;

/** One label as returned by `GET /v2/labels`. */
interface ShipStationLabel {
  shipment_id?: string;
  external_shipment_id?: string | null;
  status?: string | null;
  voided?: boolean | null;
  is_return_label?: boolean | null;
  tracking_number?: string | null;
  tracking_url?: string | null;
  carrier_code?: string | null;
  service_code?: string | null;
  ship_date?: string | null;
  shipment_cost?: { amount?: number } | null;
}

/** One fulfilment as returned by `GET /v2/fulfillments`: an order marked shipped with no label. */
interface ShipStationFulfillment {
  shipment_id?: string;
  voided?: boolean | null;
  tracking_number?: string | null;
  fulfillment_carrier_friendly_name?: string | null;
  fulfillment_provider_code?: string | null;
  ship_date?: string | null;
}

/** A parcel, whichever collection it came from. */
interface Dispatch {
  shipmentId: string | null;
  orderNumber: string | null;
  voided: boolean;
  trackingNumber: string | null;
  trackingUrl: string | null;
  carrier: string | null;
  serviceCode: string | null;
  shipDate: string | null;
  cost: number | null;
}

/**
 * Pull tracking back from ShipStation onto our orders.
 *
 * **Tracking is not on the shipment.** `GET /v2/shipments` has no tracking field and its status goes
 * `pending → label_purchased`, never `shipped`; the previous version waited for both and so could not
 * mark a single order shipped. A bought label is in `/v2/labels`; an order marked shipped by hand or
 * by a fulfilment provider is in `/v2/fulfillments`. One of our pages reads one page of each.
 *
 * Re-reading the window is safe: a parcel already recorded updates nothing, so the count returned is
 * orders that really changed.
 *
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID; every write below is scoped to it
 * @param page - 1-based page number
 * @param network - Injectable network seam for tests
 * @returns Page result for the orchestrator
 */
export async function syncShipmentsPage(
  credential: ShipStationCredential,
  storeId: string,
  page: number,
  network: SyncNetworkOptions = {}
): Promise<PageSyncResult> {
  const since = encodeURIComponent(
    new Date(Date.now() - SHIPMENT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString()
  );
  const paging = `page=${page}&page_size=${PAGE_SIZE}&sort_by=created_at&sort_dir=asc`;

  const labelPage = await shipStationFetch<{ labels?: ShipStationLabel[] }>(
    `/v2/labels?${paging}&created_at_start=${since}`,
    { credential, operation: `list labels page ${page}`, ...network }
  );
  if (!labelPage.ok) throw new Error(labelPage.error);

  // Written before the second call, so a failure there cannot hold these back.
  const labels = labelPage.data.labels ?? [];
  let updated = await recordDispatches(
    storeId,
    labels
      .filter((label) => label.status !== 'error' && label.status !== 'processing' && !label.is_return_label)
      .map((label) => ({
        shipmentId: label.shipment_id ?? null,
        orderNumber: label.external_shipment_id?.trim() || null,
        voided: label.voided === true || label.status === 'voided',
        trackingNumber: label.tracking_number ?? null,
        trackingUrl: label.tracking_url ?? null,
        carrier: label.carrier_code ?? null,
        serviceCode: label.service_code ?? null,
        shipDate: label.ship_date ?? null,
        cost: label.shipment_cost?.amount ?? null
      }))
  );

  // This collection spells its date filter differently, and silently ignores the other spelling.
  const fulfillmentPage = await shipStationFetch<{ fulfillments?: ShipStationFulfillment[] }>(
    `/v2/fulfillments?${paging}&create_date_start=${since}`,
    { credential, operation: `list fulfillments page ${page}`, ...network }
  );
  if (!fulfillmentPage.ok) throw new Error(fulfillmentPage.error);

  const fulfillments = fulfillmentPage.data.fulfillments ?? [];
  updated += await recordDispatches(
    storeId,
    fulfillments
      // A provider's fulfilment exists from the moment it is requested; only tracking means it left.
      .filter((item) => item.tracking_number || item.fulfillment_provider_code === 'external')
      .map((item) => ({
        shipmentId: item.shipment_id ?? null,
        orderNumber: null,
        voided: item.voided === true,
        trackingNumber: item.tracking_number ?? null,
        trackingUrl: null,
        carrier: item.fulfillment_carrier_friendly_name ?? null,
        serviceCode: null,
        shipDate: item.ship_date ?? null,
        cost: null
      }))
  );

  return {
    processed: labels.length + fulfillments.length,
    added: 0,
    updated,
    hasMore: labels.length === PAGE_SIZE || fulfillments.length === PAGE_SIZE
  };
}

/**
 * Write parcels onto the orders they belong to. Those belonging to the merchant's other sales
 * channels match nothing.
 *
 * @param storeId - Store UUID.
 * @param dispatches - Parcels, oldest first.
 * @returns How many orders changed.
 */
async function recordDispatches(storeId: string, dispatches: readonly Dispatch[]): Promise<number> {
  if (dispatches.length === 0) return 0;

  const announce: Array<{ id: string; tracking_number: string | null }> = [];
  const total = await db.transaction(async (client) => {
    let updated = 0;

    // Voids first, so a reprinted label on the same page wins.
    for (const parcel of dispatches.filter((item) => item.voided && item.trackingNumber)) {
      const result = await client.query(
        `UPDATE orders
            SET tracking_number = NULL, tracking_url = NULL, shipped_at = NULL,
                status = 'processing', fulfillment_status = 'unfulfilled',
                updated_at = CURRENT_TIMESTAMP
          WHERE store_id = $1
            AND (shipstation_shipment_id = $2 OR order_number = $3)
            AND tracking_number = $4
            AND status = 'shipped'`,
        [storeId, parcel.shipmentId, parcel.orderNumber, parcel.trackingNumber]
      );
      updated += result.rowCount ?? 0;
    }

    // An order sent in several parcels keeps its newest. Writing each in turn would change it, and
    // count it as updated, on every sync.
    const newest = new Map<string, Dispatch>();
    for (const parcel of dispatches) {
      const key = parcel.shipmentId ?? parcel.orderNumber;
      if (key && !parcel.voided) newest.set(key, parcel);
    }

    for (const parcel of newest.values()) {
      // `LEFT` because carrier codes outgrow the columns ("apicode-dummy-carrier" is 21 characters
      // against 20), and one overflow would roll back the whole page.
      const result = await client.query<{ id: string; tracking_number: string | null }>(
        `UPDATE orders
            SET tracking_number = COALESCE($4::text, tracking_number),
                tracking_url    = $5::text,
                carrier         = COALESCE(LEFT($6::text, 50), carrier),
                carrier_code    = COALESCE(LEFT($6::text, 20), carrier_code),
                service_code    = COALESCE(LEFT($7::text, 50), service_code),
                shipment_cost   = COALESCE($8::numeric, shipment_cost),
                shipped_at      = COALESCE(shipped_at, $9::timestamptz AT TIME ZONE 'UTC', LOCALTIMESTAMP),
                fulfillment_status = 'fulfilled',
                status          = CASE WHEN status IN ('pending', 'processing')
                                       THEN 'shipped' ELSE status END,
                updated_at      = CURRENT_TIMESTAMP
          WHERE store_id = $1
            AND (shipstation_shipment_id = $2 OR order_number = $3)
            AND (status IN ('pending', 'processing')
                 OR ($4::text IS NOT NULL AND tracking_number IS DISTINCT FROM $4::text))
          RETURNING id, tracking_number`,
        [
          storeId,
          parcel.shipmentId,
          parcel.orderNumber,
          parcel.trackingNumber,
          parcel.trackingUrl,
          parcel.carrier,
          parcel.serviceCode,
          parcel.cost,
          parcel.shipDate
        ]
      );
      updated += result.rowCount ?? 0;
      announce.push(...result.rows);
    }

    return updated;
  });

  // After the commit, so nothing is announced that then rolls back.
  for (const order of announce) {
    await enqueueOrderEmail({
      order_id: order.id,
      store_id: storeId,
      notification_type: 'shipped',
      tracking_number: order.tracking_number
    });
  }
  return total;
}

/**
 * Run one page of whichever operation was requested.
 *
 * @param operation - Sync operation.
 * @param credential - The store's ShipStation credential.
 * @param storeId - Store UUID.
 * @param page - 1-based page number.
 * @param network - Injected network primitives, for tests.
 * @param cursor - From the previous page's result, when it gave one.
 * @returns Counts for this page.
 * @throws {Error} On an unknown operation or a ShipStation failure.
 */
export async function runSyncPage(
  operation: SyncOperation,
  credential: ShipStationCredential,
  storeId: string,
  page: number,
  network: SyncNetworkOptions = {},
  cursor?: string
): Promise<PageSyncResult> {
  switch (operation) {
    case 'warehouses':
      return syncWarehousesPage(credential, storeId, network);
    case 'products':
      return syncProductsPage(credential, storeId, page, network);
    case 'inventory':
      return syncInventoryPage(credential, storeId, page, network, cursor);
    case 'inventory-warehouses':
      return syncInventoryWarehousesPage(credential, storeId, page, network, cursor);
    case 'inventory-locations':
      return syncInventoryLocationsPage(credential, storeId, page, network, cursor);
    case 'shipments':
      return syncShipmentsPage(credential, storeId, page, network);
    default: {
      const exhaustive: never = operation;
      throw new Error(`Unknown sync operation: ${String(exhaustive)}`);
    }
  }
}
