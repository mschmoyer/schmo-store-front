-- 054 — keep what a ShipStation sync found wrong with SKUs
--
-- The Sync button showed it once and a background sync only logged it, so nothing could answer "which SKUs
-- need attention?" afterwards.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.store_integrations
  -- From the last product list read to its end. Null until one has been.
  ADD COLUMN IF NOT EXISTS sku_warnings    JSONB,
  ADD COLUMN IF NOT EXISTS sku_warnings_at TIMESTAMPTZ;

-- The product list as read so far. One page cannot tell a duplicate SKU from an old link, and a queued run is
-- one job per page. Emptied when the run closes.
ALTER TABLE public.sync_runs ADD COLUMN IF NOT EXISTS catalogue JSONB;

COMMIT;
