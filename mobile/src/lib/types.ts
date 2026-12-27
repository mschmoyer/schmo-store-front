/** What the server sends. Mirrors `src/lib/mobile` and the admin routes in the web app. */

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock' | 'not_tracked';

export interface Store {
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

export interface OrderRow {
  id: string;
  orderNumber: string;
  status: string;
  customerName: string;
  totalAmount: number;
  createdAt: string;
  itemCount: number;
  imageUrl: string | null;
  notInShipStation: boolean;
  holdReason: string | null;
}

export interface OrderPage {
  orders: OrderRow[];
  pagination: { total: number; hasNext: boolean };
  summary: { unshippedCount: number; unshippedValue: number; notInShipStation: number };
}

export interface OrderDetail {
  order: {
    id: string;
    order_number: string;
    status: string;
    payment_status: string | null;
    created_at: string;
    shipped_at: string | null;
    total_amount: string;
    refunded_amount: string | null;
    discount_amount: string | null;
    shipping_amount: string | null;
    tax_amount: string | null;
    customer_first_name: string;
    customer_last_name: string;
    customer_email: string;
    customer_phone: string | null;
    shipping_address_line1: string;
    shipping_address_line2: string | null;
    shipping_city: string;
    shipping_state: string;
    shipping_postal_code: string;
    tracking_number: string | null;
    tracking_url: string | null;
    carrier: string | null;
    shipstation_shipment_id: string | null;
    not_in_shipstation: boolean;
    is_held: boolean;
    fulfillment_hold_reason: string | null;
    fulfillment_sync_error: string | null;
  };
  items: {
    id: string;
    name: string;
    sku: string;
    variantTitle: string | null;
    imageUrl: string | null;
    quantity: number;
    lineTotal: number;
  }[];
  profit: { grossProfit: number; partial: boolean };
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  slug: string;
  imageUrl: string | null;
  priceCents: number;
  stock: number;
  status: StockStatus;
  options: number;
  optionsLow: number;
  optionsOut: number;
}

export interface ProductPage {
  products: Product[];
  hasNext: boolean;
  counts: { all: number; low: number; out: number };
}

export interface Variant {
  id: string;
  title: string | null;
  sku: string | null;
  stock: number;
  lowAt: number;
  status: StockStatus;
}

export interface ProductDetail extends Omit<Product, 'options' | 'optionsLow' | 'optionsOut'> {
  basePriceCents: number;
  isActive: boolean;
  soldLast30Days: number;
  variants: Variant[];
}

export interface Home {
  store: Store;
  days: { date: string; cents: number }[];
  notInShipStation: number;
  lastShippedAt: string | null;
  orders: OrderRow[];
  lowCount: number;
  outCount: number;
  runningLow: Product[];
}

export interface AlertSettings {
  stores: { id: string; name: string; logoUrl: string | null; on: boolean }[];
  orderProblems: boolean;
  showDetails: boolean;
  available: boolean;
}

export interface ShipStationState {
  shipstation: { connected: boolean; needsAttention: boolean; lastSyncAt: string | null };
}
