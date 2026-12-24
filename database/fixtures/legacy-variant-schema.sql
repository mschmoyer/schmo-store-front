-- What production's options tables looked like before migration 047, on top of migrations up to 046.
--
-- An earlier, never merged version of variants reached production first (026_product_variants.sql,
-- 027_variant_stock_on_order.sql, 043_clerk_user_id.sql). Migration 039 then found its tables already
-- there and its CREATE ... IF NOT EXISTS steps kept the older shapes. Production's structure was
-- compared with this file on 2026-12-23. Used only by database/verify-legacy-upgrade.js.

DROP INDEX public.product_options_product_name_key, public.product_options_product_position_key;
ALTER TABLE public.product_options
  ALTER COLUMN name TYPE VARCHAR(60),
  ADD COLUMN "values" TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN value_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT product_options_product_id_fkey
    FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE,
  ADD CONSTRAINT product_options_product_name_key UNIQUE (product_id, name),
  ADD CONSTRAINT product_options_product_position_key UNIQUE (product_id, position),
  ADD CONSTRAINT product_options_value_meta_object_check CHECK (jsonb_typeof(value_meta) = 'object');
CREATE INDEX idx_product_options_product ON public.product_options (product_id, position);
CREATE INDEX idx_product_options_store ON public.product_options (store_id);
CREATE TRIGGER trg_product_options_updated_at BEFORE UPDATE ON public.product_options
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.order_items ADD COLUMN variant_id UUID, ADD COLUMN variant_title VARCHAR(400);
CREATE INDEX idx_order_items_variant ON public.order_items (variant_id) WHERE variant_id IS NOT NULL;

ALTER TABLE public.products ADD COLUMN variant_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.users ADD COLUMN clerk_user_id VARCHAR(255) UNIQUE;
