-- 050 — where a product is ordered or made
--
-- A merchant who fulfils through Printify, or reorders from a wholesaler's site, had nowhere to keep
-- the page each product was set up on. `products.supplier_id` says who; this says where.
--
-- The variant's link is optional and wins over the product's: a supplier may list XL separately, and
-- most do not. NULL on a variant means "same page as the product".
--
-- Merchant-only. No storefront query may select either column.
--
-- The checks repeat what the application validates, because these values become an href.

BEGIN;

ALTER TABLE public.products         ADD COLUMN IF NOT EXISTS sourcing_url TEXT;
ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS sourcing_url TEXT;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_sourcing_url_check;
ALTER TABLE public.products ADD CONSTRAINT products_sourcing_url_check
  CHECK (sourcing_url ~ '^https://[^[:space:]]+$' AND length(sourcing_url) <= 2048);

ALTER TABLE public.product_variants DROP CONSTRAINT IF EXISTS product_variants_sourcing_url_check;
ALTER TABLE public.product_variants ADD CONSTRAINT product_variants_sourcing_url_check
  CHECK (sourcing_url ~ '^https://[^[:space:]]+$' AND length(sourcing_url) <= 2048);

COMMENT ON COLUMN public.products.sourcing_url IS
  'Supplier page this product is ordered or made on. Merchant-only; never sent to a storefront.';
COMMENT ON COLUMN public.product_variants.sourcing_url IS
  'Supplier page for this variant, when it differs from the product''s. NULL means use the product''s.';

COMMIT;
