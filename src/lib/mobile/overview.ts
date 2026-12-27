/**
 * What the phone app's screens read: the stores someone owns, one store's day, and its stock.
 *
 * The web dashboard's figures come from a 30-day report. A phone wants today, in the shop's own
 * timezone, so "today" does not start at 7 or 8 in the evening.
 */

import { db } from '@/lib/database/connection';
import {
  buildProductWhere,
  PRODUCT_STOCK_STATUS_SQL,
  type ProductListFilters,
  type StockStatus,
} from '@/app/api/admin/products/_lib/query';
import { toCents } from '@/lib/billing/money';
import { shopperPriceSql } from '@/lib/catalog/shopperPrice';
import { storefrontUrl } from '@/lib/seo/siteUrl';
import { mapOrderListRow, NOT_IN_SHIPSTATION_SQL, ORDER_LIST_SELECT, type AdminOrderListItem, type OrderListRow } from '@/lib/services/orders';

const DEFAULT_TIMEZONE = 'America/New_York';

/** Days on the home chart, today included. */
const CHART_DAYS = 7;

/** One of the signed-in person's stores. */
export interface MobileStore {
  id: string;
  name: string;
  logoUrl: string | null;
  url: string;
  currency: string;
  isOpen: boolean;
  salesTodayCents: number;
  ordersToday: number;
  toShip: number;
}

/** One product, as the stock list shows it. */
export interface MobileProduct {
  id: string;
  name: string;
  sku: string;
  slug: string;
  imageUrl: string | null;
  priceCents: number;
  stock: number;
  status: StockStatus;
  /** Active variants, so a product with sizes can say how many of them are short. */
  options: number;
  optionsLow: number;
  optionsOut: number;
}

/** One size or colour, or the product itself when it has none. */
export interface MobileVariant {
  id: string;
  title: string | null;
  sku: string | null;
  stock: number;
  lowAt: number;
  status: StockStatus;
}

/** Everything the home screen shows. */
export interface MobileHome {
  store: MobileStore;
  days: { date: string; cents: number }[];
  notInShipStation: number;
  /** When the last parcel went out, for the caught-up message. */
  lastShippedAt: string | null;
  orders: AdminOrderListItem[];
  lowCount: number;
  outCount: number;
  runningLow: MobileProduct[];
}

/**
 * Postgres raises on a timezone it does not know, which would take the whole screen down.
 *
 * @param timezone - `stores.timezone`, free text.
 * @returns It, or the default.
 */
function usableTimezone(timezone: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timezone || DEFAULT_TIMEZONE }).resolvedOptions().timeZone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * The stores someone owns, oldest first, with today's trade.
 *
 * @param userId - The signed-in user.
 * @returns Their stores, and no one else's.
 */
export async function listMobileStores(userId: string): Promise<MobileStore[]> {
  const stores = await db.query<{
    id: string;
    store_name: string;
    store_slug: string;
    logo_url: string | null;
    currency: string | null;
    timezone: string | null;
    is_public: boolean | null;
  }>(
    `SELECT id, store_name, store_slug, logo_url, currency, timezone, is_public
       FROM stores WHERE owner_id = $1 ORDER BY created_at, id`,
    [userId]
  );
  const trade = await db.query<{ store_id: string; sales: string; orders: number; to_ship: number }>(
    `SELECT z.store_id,
            COALESCE(SUM(o.total_amount) FILTER (WHERE today.yes AND o.status <> 'cancelled'), 0) AS sales,
            (COUNT(*) FILTER (WHERE today.yes AND o.status <> 'cancelled'))::int                  AS orders,
            (COUNT(*) FILTER (WHERE o.status IN ('pending', 'processing')))::int                  AS to_ship
       FROM unnest($1::uuid[], $2::text[]) AS z(store_id, tz)
       JOIN orders o ON o.store_id = z.store_id
      CROSS JOIN LATERAL (
        SELECT (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE z.tz)::date = (now() AT TIME ZONE z.tz)::date AS yes
      ) today
      GROUP BY z.store_id`,
    [stores.rows.map((store) => store.id), stores.rows.map((store) => usableTimezone(store.timezone))]
  );
  const byStore = new Map(trade.rows.map((row) => [row.store_id, row]));

  return stores.rows.map((store) => {
    const today = byStore.get(store.id);
    return {
      id: store.id,
      name: store.store_name,
      logoUrl: store.logo_url,
      url: storefrontUrl(store.store_slug),
      currency: store.currency ?? 'USD',
      isOpen: store.is_public === true,
      salesTodayCents: toCents(today?.sales ?? 0),
      ordersToday: today?.orders ?? 0,
      toShip: today?.to_ship ?? 0,
    };
  });
}

/** Sold out first, then low, then the rest by how little is left. Untracked stock has no number to act on. */
const URGENCY_ORDER_SQL = `CASE st.status WHEN 'out_of_stock' THEN 0 WHEN 'low_stock' THEN 1
                                WHEN 'in_stock' THEN 2 ELSE 3 END, p.stock_quantity, p.name, p.id`;

/**
 * Products on sale, most urgent stock first.
 *
 * @param storeId - The store.
 * @param filters - Search and stock state.
 * @param limit - Page size.
 * @param offset - Rows to skip.
 * @returns One page.
 */
export async function listMobileProducts(
  storeId: string,
  filters: Pick<ProductListFilters, 'search' | 'stockStatus'>,
  limit: number,
  offset = 0
): Promise<MobileProduct[]> {
  const where = buildProductWhere(storeId, { ...filters, isActive: true });
  const { rows } = await db.query<{
    id: string;
    name: string;
    sku: string;
    slug: string;
    featured_image_url: string | null;
    price: string;
    stock_quantity: number | null;
    status: StockStatus;
    options: number;
    options_low: number;
    options_out: number;
  }>(
    `SELECT p.id, p.name, p.sku, p.slug, p.featured_image_url, ${shopperPriceSql('p')} AS price, p.stock_quantity,
            st.status, v.options, v.options_low, v.options_out
       FROM products p
      CROSS JOIN LATERAL (SELECT ${PRODUCT_STOCK_STATUS_SQL} AS status) st
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS options,
               (COUNT(*) FILTER (WHERE vs.on_hand > 0 AND vs.on_hand <= COALESCE(vs.low_stock_threshold, 0)))::int
                 AS options_low,
               (COUNT(*) FILTER (WHERE vs.on_hand <= 0))::int AS options_out
          FROM variant_stock vs
         WHERE vs.product_id = p.id AND vs.store_id = p.store_id AND vs.track_inventory AND vs.is_active
      ) v
      ${where.sql}
      ORDER BY ${URGENCY_ORDER_SQL}
      LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`,
    [...where.params, limit, offset]
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    sku: row.sku,
    slug: row.slug,
    imageUrl: row.featured_image_url,
    priceCents: toCents(row.price),
    stock: row.stock_quantity ?? 0,
    status: row.status,
    options: row.options,
    optionsLow: row.options_low,
    optionsOut: row.options_out,
  }));
}

/**
 * How many products on sale are low and how many are sold out.
 *
 * @param storeId - The store.
 * @returns The counts the filters show.
 */
export async function countMobileStock(storeId: string): Promise<{ all: number; low: number; out: number }> {
  const { rows } = await db.query<{ total: number; low: number; out: number }>(
    `SELECT COUNT(*)::int AS total,
            (COUNT(*) FILTER (WHERE st.status = 'low_stock'))::int    AS low,
            (COUNT(*) FILTER (WHERE st.status = 'out_of_stock'))::int AS out
       FROM products p
      CROSS JOIN LATERAL (SELECT ${PRODUCT_STOCK_STATUS_SQL} AS status) st
      WHERE p.store_id = $1 AND p.is_active`,
    [storeId]
  );
  return { all: rows[0]?.total ?? 0, low: rows[0]?.low ?? 0, out: rows[0]?.out ?? 0 };
}

/**
 * One product with the stock of each of its variants.
 *
 * @param storeId - The store.
 * @param productId - The product. Anything that is not one of this store's reads as not found.
 * @returns The product, or `null`.
 */
export async function getMobileProduct(storeId: string, productId: string) {
  const { rows } = await db.query<{
    id: string;
    name: string;
    sku: string;
    slug: string;
    featured_image_url: string | null;
    base_price: string;
    price: string;
    is_active: boolean;
    stock_quantity: number | null;
    status: StockStatus;
    sold_30d: number;
  }>(
    `SELECT p.id, p.name, p.sku, p.slug, p.featured_image_url, p.base_price, ${shopperPriceSql('p')} AS price,
            p.is_active, p.stock_quantity, ${PRODUCT_STOCK_STATUS_SQL} AS status,
            COALESCE((SELECT SUM(oi.quantity) FROM order_items oi
                        JOIN orders o ON o.id = oi.order_id AND o.store_id = p.store_id
                       WHERE oi.product_id = p.id AND o.status <> 'cancelled'
                         AND o.created_at >= LOCALTIMESTAMP - INTERVAL '30 days'), 0)::int AS sold_30d
       FROM products p WHERE p.id::text = $1 AND p.store_id = $2`,
    [productId, storeId]
  );
  const row = rows[0];
  if (!row) return null;

  const variants = await db.query<{
    variant_id: string;
    title: string | null;
    sku: string | null;
    on_hand: number;
    low_stock_threshold: number | null;
    track_inventory: boolean;
  }>(
    `SELECT variant_id, title, sku, on_hand, low_stock_threshold, track_inventory FROM variant_stock
      WHERE store_id = $1 AND product_id = $2 AND (is_active OR NOT $3::boolean) ORDER BY position, variant_id`,
    [storeId, row.id, row.is_active]
  );

  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    slug: row.slug,
    imageUrl: row.featured_image_url,
    priceCents: toCents(row.price),
    basePriceCents: toCents(row.base_price),
    isActive: row.is_active,
    stock: row.stock_quantity ?? 0,
    status: row.status,
    soldLast30Days: row.sold_30d,
    variants: variants.rows.map((variant): MobileVariant => {
      const lowAt = variant.low_stock_threshold ?? 0;
      return {
        id: variant.variant_id,
        title: variant.title === 'Default Title' ? null : variant.title,
        sku: variant.sku,
        stock: variant.on_hand,
        lowAt,
        status: !variant.track_inventory
          ? 'not_tracked'
          : variant.on_hand <= 0
            ? 'out_of_stock'
            : variant.on_hand <= lowAt
              ? 'low_stock'
              : 'in_stock',
      };
    }),
  };
}

/** A product as {@link getMobileProduct} returns it. */
export type MobileProductDetail = NonNullable<Awaited<ReturnType<typeof getMobileProduct>>>;

/**
 * One store's day.
 *
 * @param userId - The signed-in user.
 * @param storeId - One of their stores.
 * @returns The home screen, or `null` when the store is not theirs.
 */
export async function getMobileHome(userId: string, storeId: string): Promise<MobileHome | null> {
  const store = (await listMobileStores(userId)).find((candidate) => candidate.id === storeId);
  if (!store) return null;
  const timezone = usableTimezone(
    (await db.query<{ timezone: string | null }>('SELECT timezone FROM stores WHERE id = $1', [storeId])).rows[0]?.timezone ?? null
  );

  const [days, orders, counts, stock, low, out] = await Promise.all([
    db.query<{ day: string; sales: string }>(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COALESCE(SUM(o.total_amount), 0) AS sales
         FROM generate_series((now() AT TIME ZONE $2)::date - ($3::int - 1), (now() AT TIME ZONE $2)::date, '1 day') d(day)
         LEFT JOIN orders o
           ON o.store_id = $1 AND o.status <> 'cancelled'
          AND o.created_at >= LOCALTIMESTAMP - make_interval(days => $3::int + 1)
          AND (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE $2)::date = d.day::date
        GROUP BY d.day ORDER BY d.day`,
      [storeId, timezone, CHART_DAYS]
    ),
    // Newest first, unlike the Orders tab's oldest first: this is where someone looks after an alert.
    db.query<OrderListRow>(
      `${ORDER_LIST_SELECT} WHERE o.store_id = $1 AND o.status IN ('pending', 'processing')
        GROUP BY o.id ORDER BY o.created_at DESC LIMIT 3`,
      [storeId]
    ),
    db.query<{ missing: number; last_shipped: Date | null }>(
      `SELECT (COUNT(*) FILTER (WHERE ${NOT_IN_SHIPSTATION_SQL}))::int AS missing,
              MAX(o.shipped_at) AS last_shipped
         FROM orders o WHERE o.store_id = $1`,
      [storeId]
    ),
    countMobileStock(storeId),
    listMobileProducts(storeId, { stockStatus: 'low_stock' }, 3),
    listMobileProducts(storeId, { stockStatus: 'out_of_stock' }, 3),
  ]);

  return {
    store,
    days: days.rows.map((row) => ({ date: row.day, cents: toCents(row.sales) })),
    notInShipStation: counts.rows[0]?.missing ?? 0,
    lastShippedAt: counts.rows[0]?.last_shipped ? new Date(counts.rows[0].last_shipped).toISOString() : null,
    orders: orders.rows.map(mapOrderListRow),
    lowCount: stock.low,
    outCount: stock.out,
    runningLow: [...out, ...low].slice(0, 3),
  };
}
