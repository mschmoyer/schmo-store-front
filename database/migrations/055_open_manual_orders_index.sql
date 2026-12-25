-- The inventory sync asks, for every SKU, which open orders added by hand hold it. Only those are indexed,
-- so a store's whole order history is never read. `UNITS_SHIPSTATION_MISSES` must keep the same status list.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_orders_open_manual
  ON public.orders (store_id)
  WHERE source = 'manual' AND status IN ('pending', 'processing');

COMMIT;
