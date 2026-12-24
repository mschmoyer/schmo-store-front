-- 047 — the variant is what gets stocked, sold and shipped
--
-- Migration 039 gave every product at least one variant and left stock, checkout and orders keyed by
-- product. So "XL / Black" could be described and not counted, priced, held or picked. This moves
-- each of those onto the variant.
--
-- What happens to existing rows: every product has exactly one variant today, so each stock balance,
-- movement, hold and purchase line belongs to that one. Nothing is split or invented.
--
-- Five rules the database now keeps, so that no route, import or sync can forget them:
--
--   1. A stock movement names a variant. Naming only a product works while the product has one
--      variant and is refused the moment it has more, because choosing for the caller is how the
--      wrong size gets shipped.
--   2. A SKU belongs to one variant per store, whatever its letter case.
--   3. While a product has options, its own price and SKU columns are a summary of its variants,
--      rewritten from them on every write.
--   4. Units in an unfinished checkout are held by a row with an expiry. Nothing has to run for a
--      hold to lapse: every reader ignores a row whose time has passed.
--   5. What an order line sold cannot be edited afterwards.

BEGIN;

/* ------------------------------------------------------------------ *
 * 1. The variant on every stock table
 * ------------------------------------------------------------------ */

ALTER TABLE public.inventory_levels       ADD COLUMN IF NOT EXISTS variant_id UUID;
ALTER TABLE public.inventory_transactions ADD COLUMN IF NOT EXISTS variant_id UUID;
ALTER TABLE public.inventory_holds        ADD COLUMN IF NOT EXISTS variant_id UUID;
ALTER TABLE public.purchase_order_items   ADD COLUMN IF NOT EXISTS variant_id UUID;

UPDATE public.inventory_levels l
   SET variant_id = v.id
  FROM (SELECT DISTINCT ON (product_id) product_id, id
          FROM public.product_variants ORDER BY product_id, position, created_at) v
 WHERE v.product_id = l.product_id AND l.variant_id IS NULL;

/* The two histories refuse UPDATE. Saying which variant an old movement was for changes no quantity
 * and no reason, so the guard is lifted for exactly these two statements. */
ALTER TABLE public.inventory_transactions DISABLE TRIGGER trg_inventory_transactions_immutable;
UPDATE public.inventory_transactions t
   SET variant_id = v.id
  FROM (SELECT DISTINCT ON (product_id) product_id, id
          FROM public.product_variants ORDER BY product_id, position, created_at) v
 WHERE v.product_id = t.product_id AND t.variant_id IS NULL;
ALTER TABLE public.inventory_transactions ENABLE TRIGGER trg_inventory_transactions_immutable;

ALTER TABLE public.inventory_holds DISABLE TRIGGER trg_inventory_holds_immutable;
UPDATE public.inventory_holds h
   SET variant_id = v.id
  FROM (SELECT DISTINCT ON (product_id) product_id, id
          FROM public.product_variants ORDER BY product_id, position, created_at) v
 WHERE v.product_id = h.product_id AND h.variant_id IS NULL;
ALTER TABLE public.inventory_holds ENABLE TRIGGER trg_inventory_holds_immutable;

UPDATE public.purchase_order_items i
   SET variant_id = v.id
  FROM (SELECT DISTINCT ON (product_id) product_id, id
          FROM public.product_variants ORDER BY product_id, position, created_at) v
 WHERE v.product_id = i.product_id AND i.variant_id IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.inventory_levels WHERE variant_id IS NULL) THEN
    RAISE EXCEPTION 'A stock balance has no variant to belong to; 039 should have made that impossible';
  END IF;
END $$;

ALTER TABLE public.inventory_levels ALTER COLUMN variant_id SET NOT NULL;

/* Three option values of 120 characters do not fit in 255. */
ALTER TABLE public.product_variants ALTER COLUMN title TYPE VARCHAR(500);

/* The (id, product_id, store_id) key is what lets a foreign key prove a variant belongs to the
 * product beside it, not merely that it exists. */
DO $$
DECLARE
  v_clashes TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_variants_id_product_store_key') THEN
    ALTER TABLE public.product_variants
      ADD CONSTRAINT product_variants_id_product_store_key UNIQUE (id, product_id, store_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_levels_variant_fkey') THEN
    ALTER TABLE public.inventory_levels
      ADD CONSTRAINT inventory_levels_variant_fkey FOREIGN KEY (variant_id, product_id, store_id)
      REFERENCES public.product_variants (id, product_id, store_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_items_variant_fkey') THEN
    ALTER TABLE public.purchase_order_items
      ADD CONSTRAINT purchase_order_items_variant_fkey FOREIGN KEY (variant_id)
      REFERENCES public.product_variants (id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_levels_variant_location_key') THEN
    ALTER TABLE public.inventory_levels
      ADD CONSTRAINT inventory_levels_variant_location_key UNIQUE (store_id, variant_id, location_id);
  END IF;
  /* Rule 2. Checked at the end of each statement, so a bulk edit may swap two SKUs in one UPDATE.
   * An exclusion constraint because a unique one cannot be both on lower(sku) and deferrable; its
   * violations are 23P01, not 23505. */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_variants_store_sku_key') THEN
    SELECT string_agg(skus, '; ') INTO v_clashes
      FROM (SELECT string_agg(sku, ', ' ORDER BY sku) || ' (store ' || store_id || ')' AS skus
              FROM public.product_variants
             GROUP BY store_id, lower(sku) HAVING COUNT(*) > 1 LIMIT 20) c;
    IF v_clashes IS NOT NULL THEN
      RAISE EXCEPTION 'These SKUs differ only by letter case. Rename or delete one of each, then migrate again: %', v_clashes;
    END IF;
    ALTER TABLE public.product_variants
      ADD CONSTRAINT product_variants_store_sku_key
      EXCLUDE USING btree (store_id WITH =, lower(sku) WITH =)
      DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END $$;

ALTER TABLE public.inventory_levels
  DROP CONSTRAINT IF EXISTS inventory_levels_store_id_product_id_location_id_key;
DROP INDEX IF EXISTS public.idx_product_variants_sku;

/* SKUs are looked up without regard to case, which the plain unique indexes cannot serve. */
CREATE INDEX IF NOT EXISTS idx_products_store_lower_sku ON public.products (store_id, lower(sku));
CREATE INDEX IF NOT EXISTS idx_inventory_store_lower_sku ON public.inventory (store_id, lower(sku));

CREATE INDEX IF NOT EXISTS inventory_transactions_variant_sequence_idx
  ON public.inventory_transactions (variant_id, location_id, sequence DESC);

COMMENT ON COLUMN public.inventory_transactions.variant_id IS
  'Deliberately not a foreign key: the history outlives a variant the merchant removes.';

/* ------------------------------------------------------------------ *
 * 2. Option values can look like themselves
 * ------------------------------------------------------------------ */

ALTER TABLE public.product_option_values
  ADD COLUMN IF NOT EXISTS swatch VARCHAR(7),
  ADD COLUMN IF NOT EXISTS image_media_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_option_values_swatch_hex') THEN
    ALTER TABLE public.product_option_values
      ADD CONSTRAINT product_option_values_swatch_hex
      CHECK (swatch IS NULL OR swatch ~ '^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'product_option_values_image_media_id_store_id_fkey'
  ) THEN
    ALTER TABLE public.product_option_values
      ADD CONSTRAINT product_option_values_image_media_id_store_id_fkey
      FOREIGN KEY (image_media_id, store_id) REFERENCES public.product_media (id, store_id);
  END IF;
END $$;

/* ------------------------------------------------------------------ *
 * 3. Which variant did the caller mean
 * ------------------------------------------------------------------ */

/**
 * Resolve the variant a stock write is about.
 *
 * Given one, proves it belongs to this product and store. Given none, answers only when the product
 * has a single variant.
 */
CREATE OR REPLACE FUNCTION public.resolve_stock_variant(
  p_store_id UUID, p_product_id UUID, p_variant_id UUID
) RETURNS UUID AS $$
DECLARE
  v_ids UUID[];
BEGIN
  IF p_variant_id IS NOT NULL THEN
    PERFORM 1 FROM public.product_variants
      WHERE id = p_variant_id AND product_id = p_product_id AND store_id = p_store_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Variant % does not belong to product % in store %',
        p_variant_id, p_product_id, p_store_id USING ERRCODE = 'foreign_key_violation';
    END IF;
    RETURN p_variant_id;
  END IF;

  SELECT ARRAY(SELECT id FROM public.product_variants
                WHERE product_id = p_product_id AND store_id = p_store_id LIMIT 2) INTO v_ids;

  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'Product % is not in store %', p_product_id, p_store_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF cardinality(v_ids) > 1 THEN
    RAISE EXCEPTION 'This product has several variants. Choose which one the stock change is for.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN v_ids[1];
END;
$$ LANGUAGE plpgsql STABLE;

/* Adding a parameter would leave the old signature behind as an overload that still writes by
 * product, so both functions are dropped and recreated. */
DROP FUNCTION IF EXISTS public.post_inventory_movement(
  UUID, UUID, INTEGER, inventory_reason, UUID, VARCHAR, UUID, UUID, TEXT, NUMERIC);
DROP FUNCTION IF EXISTS public.post_inventory_hold(
  UUID, UUID, INTEGER, inventory_reason, UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.post_inventory_movement(
  p_store_id       UUID,
  p_product_id     UUID,
  p_delta          INTEGER,
  p_reason         inventory_reason,
  p_location_id    UUID DEFAULT NULL,
  p_reference_type VARCHAR DEFAULT NULL,
  p_reference_id   UUID DEFAULT NULL,
  p_actor_user_id  UUID DEFAULT NULL,
  p_note           TEXT DEFAULT NULL,
  p_unit_cost      NUMERIC DEFAULT NULL,
  p_variant_id     UUID DEFAULT NULL
) RETURNS public.inventory_transactions AS $$
DECLARE
  v_location_id UUID;
  v_variant_id UUID;
  v_sku VARCHAR(255);
  v_cost NUMERIC(12, 4);
  v_balance INTEGER;
  v_row public.inventory_transactions;
BEGIN
  IF p_delta = 0 THEN
    RAISE EXCEPTION 'A movement of zero units is not a movement' USING ERRCODE = 'check_violation';
  END IF;

  v_location_id := COALESCE(
    p_location_id,
    (SELECT id FROM public.inventory_locations WHERE store_id = p_store_id AND is_default LIMIT 1)
  );
  IF v_location_id IS NULL THEN
    RAISE EXCEPTION 'Store % has no default inventory location', p_store_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- Proves the product and variant belong to the store, so no caller can post into another tenant.
  v_variant_id := public.resolve_stock_variant(p_store_id, p_product_id, p_variant_id);
  /* Product first, then its stock row: the order checkout takes them in. The projection trigger
   * locks the product after the stock row, so without this an adjustment and a paid order for the
   * same item could each hold what the other needs. */
  PERFORM 1 FROM public.products WHERE id = p_product_id AND store_id = p_store_id FOR UPDATE;
  SELECT sku, cost_price INTO v_sku, v_cost FROM public.product_variants WHERE id = v_variant_id;

  INSERT INTO public.inventory_levels (store_id, product_id, variant_id, location_id, on_hand)
  VALUES (p_store_id, p_product_id, v_variant_id, v_location_id, p_delta)
  ON CONFLICT (store_id, variant_id, location_id) DO UPDATE
    SET on_hand = public.inventory_levels.on_hand + EXCLUDED.on_hand, updated_at = NOW()
  RETURNING on_hand INTO v_balance;

  INSERT INTO public.inventory_transactions (
    store_id, product_id, variant_id, location_id, sku, reason, delta, balance_after,
    unit_cost, reference_type, reference_id, actor_user_id, note
  ) VALUES (
    p_store_id, p_product_id, v_variant_id, v_location_id, v_sku, p_reason, p_delta, v_balance,
    COALESCE(p_unit_cost, v_cost), p_reference_type, p_reference_id, p_actor_user_id, p_note
  ) RETURNING * INTO v_row;

  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.post_inventory_hold(
  p_store_id      UUID,
  p_product_id    UUID,
  p_delta         INTEGER,
  p_reason        inventory_reason,
  p_location_id   UUID DEFAULT NULL,
  p_actor_user_id UUID DEFAULT NULL,
  p_note          TEXT DEFAULT NULL,
  p_variant_id    UUID DEFAULT NULL
) RETURNS public.inventory_holds AS $$
DECLARE
  v_location_id UUID;
  v_variant_id UUID;
  v_sku VARCHAR(255);
  v_level RECORD;
  v_row public.inventory_holds;
BEGIN
  IF p_delta = 0 THEN
    RAISE EXCEPTION 'A hold of zero units records nothing';
  END IF;

  v_variant_id := public.resolve_stock_variant(p_store_id, p_product_id, p_variant_id);
  PERFORM 1 FROM public.products WHERE id = p_product_id AND store_id = p_store_id FOR UPDATE;
  SELECT sku INTO v_sku FROM public.product_variants WHERE id = v_variant_id;

  v_location_id := COALESCE(
    p_location_id,
    (SELECT id FROM public.inventory_locations WHERE store_id = p_store_id AND is_default LIMIT 1)
  );
  IF v_location_id IS NULL THEN
    RAISE EXCEPTION 'Store % has no default inventory location', p_store_id;
  END IF;

  SELECT * INTO v_level FROM public.inventory_levels
   WHERE store_id = p_store_id AND variant_id = v_variant_id AND location_id = v_location_id
     FOR UPDATE;

  IF v_level IS NULL THEN
    RAISE EXCEPTION 'There is no stock of % at that location to hold', v_sku;
  END IF;
  IF p_delta > 0 AND p_delta > v_level.available THEN
    RAISE EXCEPTION
      'Only % units of % are available to hold at that location', v_level.available, v_sku;
  END IF;
  IF p_delta < 0 AND (-p_delta) > v_level.unavailable THEN
    RAISE EXCEPTION 'Only % units of % are being held at that location', v_level.unavailable, v_sku;
  END IF;

  UPDATE public.inventory_levels
     SET unavailable = unavailable + p_delta, updated_at = NOW()
   WHERE store_id = p_store_id AND variant_id = v_variant_id AND location_id = v_location_id
   RETURNING * INTO v_level;

  INSERT INTO public.inventory_holds
    (store_id, product_id, variant_id, location_id, sku, delta, held_after, reason, note, actor_user_id)
  VALUES
    (p_store_id, p_product_id, v_variant_id, v_location_id, v_sku, p_delta, v_level.unavailable,
     p_reason, p_note, p_actor_user_id)
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

/* A receipt posted by SKU has to find the variant with that SKU, not the product. */
CREATE OR REPLACE FUNCTION public.update_inventory_on_po_receipt(
  po_item_id UUID, received_quantity INTEGER, warehouse_id_param VARCHAR DEFAULT NULL
) RETURNS BOOLEAN AS $$
DECLARE
  v_item RECORD;
BEGIN
  SELECT poi.product_id, poi.variant_id, poi.product_sku, po.store_id INTO v_item
    FROM public.purchase_order_items poi
    JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
   WHERE poi.id = po_item_id;
  IF v_item.product_sku IS NULL THEN RETURN FALSE; END IF;

  INSERT INTO public.inventory
    (store_id, sku, available, on_hand, allocated, warehouse_id, warehouse_name)
  VALUES (v_item.store_id, v_item.product_sku, received_quantity, received_quantity, 0,
          warehouse_id_param, COALESCE(warehouse_id_param, 'MAIN'))
  ON CONFLICT (store_id, sku, warehouse_id) DO UPDATE
    SET available = inventory.available + received_quantity,
        on_hand = inventory.on_hand + received_quantity, updated_at = CURRENT_TIMESTAMP;

  IF v_item.product_id IS NOT NULL AND received_quantity <> 0 THEN
    PERFORM public.post_inventory_movement(
      p_store_id => v_item.store_id, p_product_id => v_item.product_id,
      p_delta => received_quantity, p_reason => 'po_receipt'::inventory_reason,
      p_reference_type => 'purchase_order_item', p_reference_id => po_item_id,
      p_variant_id => v_item.variant_id);
  END IF;
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

/* ------------------------------------------------------------------ *
 * 4. Option keys, kept by statement rather than by row
 *
 * 039 recomputed a key once per value written. Three values on 2,048 variants made 6,144 updates.
 * ------------------------------------------------------------------ */

CREATE OR REPLACE FUNCTION public.refresh_variant_option_keys_stmt()
RETURNS TRIGGER AS $$
BEGIN
  /* This expression must match 039's refresh_variant_option_key, or a key written by one would not
   * collide with the same combination written by the other. */
  UPDATE public.product_variants v
     SET option_key = k.option_key, updated_at = NOW()
    FROM (
      SELECT t.variant_id,
             COALESCE((SELECT string_agg(vov.option_id::text || ':' || vov.value_id::text, '|'
                                         ORDER BY vov.option_id)
                         FROM public.variant_option_values vov
                        WHERE vov.variant_id = t.variant_id), '') AS option_key
        FROM (SELECT DISTINCT variant_id FROM changed) t
    ) k
   WHERE v.id = k.variant_id AND v.option_key IS DISTINCT FROM k.option_key;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_variant_option_values_key ON public.variant_option_values;
DROP TRIGGER IF EXISTS trg_variant_option_values_key_ins ON public.variant_option_values;
CREATE TRIGGER trg_variant_option_values_key_ins AFTER INSERT ON public.variant_option_values
  REFERENCING NEW TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION public.refresh_variant_option_keys_stmt();
DROP TRIGGER IF EXISTS trg_variant_option_values_key_del ON public.variant_option_values;
CREATE TRIGGER trg_variant_option_values_key_del AFTER DELETE ON public.variant_option_values
  REFERENCING OLD TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION public.refresh_variant_option_keys_stmt();
DROP TRIGGER IF EXISTS trg_variant_option_values_key_upd ON public.variant_option_values;
CREATE TRIGGER trg_variant_option_values_key_upd AFTER UPDATE ON public.variant_option_values
  REFERENCING NEW TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION public.refresh_variant_option_keys_stmt();

/* ------------------------------------------------------------------ *
 * 5. A product with options summarises its variants
 * ------------------------------------------------------------------ */

/**
 * Rewrite a product's sellable columns from its variants, when it has options.
 *
 * The price shown is the cheapest one on sale, which is what a "from" price means. A direct write to
 * any of these columns is replaced rather than honoured: the variant is what checkout charges.
 */
CREATE OR REPLACE FUNCTION public.summarise_product_variants()
RETURNS TRIGGER AS $$
DECLARE
  v_first RECORD;
  v_cheapest RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.product_options o
                  WHERE o.product_id = NEW.id AND o.store_id = NEW.store_id) THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_first FROM public.product_variants
   WHERE product_id = NEW.id AND store_id = NEW.store_id
   ORDER BY is_active DESC, position, id LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT base_price, sale_price INTO v_cheapest FROM public.product_variants
   WHERE product_id = NEW.id AND store_id = NEW.store_id
   ORDER BY is_active DESC,
            CASE WHEN sale_price > 0 AND sale_price < base_price THEN sale_price ELSE base_price END,
            position, id LIMIT 1;

  NEW.sku                    := v_first.sku;
  NEW.barcode                := v_first.barcode;
  NEW.cost_price             := v_first.cost_price;
  NEW.weight                 := v_first.weight;
  NEW.weight_unit            := v_first.weight_unit;
  NEW.shipstation_product_id := NULL;
  NEW.base_price             := v_cheapest.base_price;
  NEW.sale_price             := v_cheapest.sale_price;
  NEW.override_price         := NULL;
  SELECT bool_or(requires_shipping), bool_or(track_inventory), bool_and(allow_backorder)
    INTO NEW.requires_shipping, NEW.track_inventory, NEW.allow_backorder
    FROM public.product_variants WHERE product_id = NEW.id AND store_id = NEW.store_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_summarise_variants ON public.products;
CREATE TRIGGER trg_products_summarise_variants BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.summarise_product_variants();

/**
 * 039's bridge the other way, product to its only variant. It decided by counting variants, so it
 * also fired halfway through adding options, and wrote the product's summary over the variant.
 */
CREATE OR REPLACE FUNCTION public.sync_default_variant_from_product()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.product_options o
              WHERE o.product_id = NEW.id AND o.store_id = NEW.store_id) THEN
    RETURN NULL;
  END IF;

  UPDATE public.product_variants v
     SET sku                    = NEW.sku,
         barcode                = NEW.barcode,
         base_price             = NEW.base_price,
         sale_price             = NEW.sale_price,
         cost_price             = NEW.cost_price,
         weight                 = NEW.weight,
         weight_unit            = COALESCE(NEW.weight_unit, 'lb'),
         requires_shipping      = COALESCE(NEW.requires_shipping, TRUE),
         hs_code                = NEW.hs_code,
         country_of_origin      = NEW.country_of_origin,
         track_inventory        = COALESCE(NEW.track_inventory, TRUE),
         allow_backorder        = COALESCE(NEW.allow_backorder, FALSE),
         low_stock_threshold    = NEW.low_stock_threshold,
         reorder_point          = NEW.reorder_point,
         shipstation_product_id = NEW.shipstation_product_id,
         is_active              = COALESCE(NEW.is_active, FALSE),
         updated_at             = NOW()
   WHERE v.product_id = NEW.id AND v.store_id = NEW.store_id AND v.option_key = '';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

/* Positions 1 to 3 leave no spare number to park one in, so two options can only change places if
 * the check waits for the end of the statement. */
-- Production's options table came from an earlier version of variants, where these two names belong to
-- constraints. An index that serves a constraint can only be dropped through it.
ALTER TABLE public.product_options DROP CONSTRAINT IF EXISTS product_options_product_position_key;
DROP INDEX IF EXISTS public.product_options_product_position_key;
ALTER TABLE public.product_options DROP CONSTRAINT IF EXISTS product_options_product_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS product_options_product_name_key
  ON public.product_options (store_id, product_id, lower(name));
ALTER TABLE public.product_options ALTER COLUMN name TYPE VARCHAR(100);
ALTER TABLE public.product_options DROP CONSTRAINT IF EXISTS product_options_position_unique;
ALTER TABLE public.product_options ADD CONSTRAINT product_options_position_unique
  UNIQUE (store_id, product_id, position) DEFERRABLE INITIALLY IMMEDIATE;

/** After any write to variants: enforce the 2,048 limit and refresh their products' summaries. */
CREATE OR REPLACE FUNCTION public.after_variants_changed()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM public.product_variants v
     WHERE v.product_id IN (SELECT DISTINCT product_id FROM changed)
     GROUP BY v.product_id HAVING COUNT(*) > 2048
  ) THEN
    RAISE EXCEPTION 'A product can have at most 2,048 variants' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.products p SET updated_at = NOW()
   WHERE p.id IN (SELECT DISTINCT product_id FROM changed)
     AND EXISTS (SELECT 1 FROM public.product_options o
                  WHERE o.product_id = p.id AND o.store_id = p.store_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_variants_changed_ins ON public.product_variants;
CREATE TRIGGER trg_variants_changed_ins AFTER INSERT ON public.product_variants
  REFERENCING NEW TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION public.after_variants_changed();
DROP TRIGGER IF EXISTS trg_variants_changed_upd ON public.product_variants;
CREATE TRIGGER trg_variants_changed_upd AFTER UPDATE ON public.product_variants
  REFERENCING NEW TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION public.after_variants_changed();
DROP TRIGGER IF EXISTS trg_variants_changed_del ON public.product_variants;
CREATE TRIGGER trg_variants_changed_del AFTER DELETE ON public.product_variants
  REFERENCING OLD TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION public.after_variants_changed();

/* ------------------------------------------------------------------ *
 * 6. Units held by an unfinished checkout
 * ------------------------------------------------------------------ */

CREATE TABLE IF NOT EXISTS public.checkout_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores (id) ON DELETE CASCADE,
  -- One checkout attempt. Minted before Stripe is called, so the units are held first.
  hold_id UUID NOT NULL,
  -- NULL until Stripe has answered. A hold whose request died there simply expires.
  stripe_checkout_session_id VARCHAR(255),
  product_id UUID NOT NULL,
  variant_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  -- A hash of the address that asked, so one visitor cannot hold a shop's stock many times over.
  client_key CHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  released_at TIMESTAMPTZ,
  outcome VARCHAR(16) CHECK (outcome IN ('sold', 'expired', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT checkout_reservations_variant_fkey FOREIGN KEY (variant_id, product_id, store_id)
    REFERENCES public.product_variants (id, product_id, store_id) ON DELETE CASCADE,
  CONSTRAINT checkout_reservations_one_line UNIQUE (hold_id, variant_id),
  CONSTRAINT checkout_reservations_outcome CHECK ((released_at IS NULL) = (outcome IS NULL))
);

CREATE INDEX IF NOT EXISTS checkout_reservations_active_idx
  ON public.checkout_reservations (variant_id, expires_at) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS checkout_reservations_session_idx
  ON public.checkout_reservations (stripe_checkout_session_id)
  WHERE stripe_checkout_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS checkout_reservations_client_idx
  ON public.checkout_reservations (store_id, client_key) WHERE released_at IS NULL;

COMMENT ON TABLE public.checkout_reservations IS
  'Units promised to a checkout that has not finished. Active means released_at IS NULL AND '
  'expires_at > now(); nothing has to run for a hold to lapse. Read through sellable.ts.';

/* ------------------------------------------------------------------ *
 * 7. What the order line sold
 * ------------------------------------------------------------------ */

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS variant_id UUID,
  ADD COLUMN IF NOT EXISTS variant_title VARCHAR(500),
  ADD COLUMN IF NOT EXISTS variant_options JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS weight NUMERIC(10, 3),
  ADD COLUMN IF NOT EXISTS weight_unit VARCHAR(10),
  ADD COLUMN IF NOT EXISTS requires_shipping BOOLEAN,
  ADD COLUMN IF NOT EXISTS barcode VARCHAR(255);

COMMENT ON COLUMN public.order_items.variant_id IS
  'The variant sold. Deliberately not a foreign key: a sale outlives the variant. NULL on orders '
  'from before migration 047, whose product_sku already says what was sold.';
COMMENT ON COLUMN public.order_items.variant_options IS
  '[{"name","value"}] as they read when sold. Choices only; free-form personalisation is not this.';

-- Both can exist already in an older shape, which IF NOT EXISTS above and below would keep.
ALTER TABLE public.order_items ALTER COLUMN variant_title TYPE VARCHAR(500);
DROP INDEX IF EXISTS public.idx_order_items_variant;
CREATE INDEX IF NOT EXISTS idx_order_items_variant
  ON public.order_items (store_id, variant_id) WHERE variant_id IS NOT NULL;

/** Rule 5. The picture is exempt: media clean-up may drop a link to a file that is gone. */
CREATE OR REPLACE FUNCTION public.order_item_snapshot_is_immutable()
RETURNS TRIGGER AS $$
BEGIN
  IF (OLD.product_id, OLD.variant_id, OLD.product_sku, OLD.product_name, OLD.variant_title,
      OLD.variant_options, OLD.quantity, OLD.unit_price)
     IS DISTINCT FROM
     (NEW.product_id, NEW.variant_id, NEW.product_sku, NEW.product_name, NEW.variant_title,
      NEW.variant_options, NEW.quantity, NEW.unit_price) THEN
    RAISE EXCEPTION 'An order line records what was sold and cannot be changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_order_item_snapshot_immutable ON public.order_items;
CREATE TRIGGER trg_order_item_snapshot_immutable BEFORE UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.order_item_snapshot_is_immutable();

CREATE OR REPLACE FUNCTION public.trigger_snapshot_order_item_unit_cost()
RETURNS TRIGGER AS $$
BEGIN
  -- Respect a cost the caller set deliberately (backfills, corrected imports).
  IF NEW.unit_cost IS NULL THEN
    SELECT COALESCE(
      (SELECT v.cost_price FROM product_variants v
        WHERE v.id = NEW.variant_id AND v.product_id = NEW.product_id),
      (SELECT p.cost_price FROM products p WHERE p.id = NEW.product_id)
    ) INTO NEW.unit_cost;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

/**
 * Take a sold line out of stock, and put it back when the line is removed.
 *
 * Never raises over which variant was meant. The shopper has paid by the time this runs, and an
 * order that cannot be written is worse than a count that has to be corrected: the application
 * flags such an order and keeps it out of fulfilment.
 */
CREATE OR REPLACE FUNCTION public.trigger_update_inventory_on_order()
RETURNS TRIGGER AS $$
DECLARE
  v_store_id UUID;
  v_variant RECORD;
  v_sale public.inventory_transactions;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.product_id IS NULL OR COALESCE(NEW.quantity, 0) = 0 THEN RETURN NEW; END IF;
    SELECT store_id INTO v_store_id FROM public.products WHERE id = NEW.product_id;
    IF v_store_id IS NULL THEN RETURN NEW; END IF;

    SELECT v.id, v.track_inventory INTO v_variant
      FROM public.product_variants v
     WHERE v.product_id = NEW.product_id AND v.store_id = v_store_id
       AND (v.id = NEW.variant_id
            OR (NEW.variant_id IS NULL
                AND 1 = (SELECT COUNT(*) FROM public.product_variants s
                          WHERE s.product_id = NEW.product_id)));
    IF NOT FOUND OR NOT v_variant.track_inventory THEN RETURN NEW; END IF;

    IF EXISTS (SELECT 1 FROM public.inventory_transactions
                WHERE reference_type = 'order_item' AND reference_id = NEW.id) THEN
      RETURN NEW;
    END IF;

    PERFORM public.post_inventory_movement(
      p_store_id => v_store_id, p_product_id => NEW.product_id, p_delta => -NEW.quantity,
      p_reason => 'sale'::inventory_reason, p_reference_type => 'order_item',
      p_reference_id => NEW.id, p_unit_cost => NEW.unit_cost, p_variant_id => v_variant.id);
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    -- Reverse the sale that was actually posted, onto the variant it was posted against.
    SELECT * INTO v_sale FROM public.inventory_transactions
     WHERE reference_type = 'order_item' AND reference_id = OLD.id AND reason = 'sale' LIMIT 1;
    IF v_sale.id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.product_variants
       WHERE id = v_sale.variant_id AND product_id = v_sale.product_id
    ) THEN
      RETURN OLD;
    END IF;

    PERFORM public.post_inventory_movement(
      p_store_id => v_sale.store_id, p_product_id => v_sale.product_id, p_delta => OLD.quantity,
      p_reason => 'return_to_stock'::inventory_reason, p_reference_type => 'order_item',
      p_reference_id => OLD.id, p_note => 'Order line removed', p_variant_id => v_sale.variant_id);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

/* ------------------------------------------------------------------ *
 * 8. Paid, but not safe to ship yet
 * ------------------------------------------------------------------ */

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS fulfillment_hold_reason TEXT,
  ADD COLUMN IF NOT EXISTS fulfillment_hold_released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS fulfillment_hold_released_by UUID;

COMMENT ON COLUMN public.orders.fulfillment_hold_reason IS
  'Why a paid order must not be shipped yet, in words for the merchant. Held while this is set and '
  'fulfillment_hold_released_at is NULL.';

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_fulfillment_sync_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_fulfillment_sync_status_check
  CHECK (fulfillment_sync_status IN
    ('pending', 'queued', 'pushed', 'failed', 'not_applicable', 'on_hold'));

/* ------------------------------------------------------------------ *
 * 9. Stock by variant, for every report that adds up a catalogue
 * ------------------------------------------------------------------ */

CREATE OR REPLACE VIEW public.variant_stock AS
SELECT v.store_id, v.product_id, v.id AS variant_id, v.sku, v.barcode, v.title, v.position,
       p.name AS product_name, p.category_id,
       (v.is_active AND p.is_active) AS is_active,
       v.track_inventory, v.allow_backorder,
       COALESCE(v.low_stock_threshold, p.low_stock_threshold) AS low_stock_threshold,
       v.cost_price,
       COALESCE(p.override_price, NULLIF(v.sale_price, 0), v.base_price) AS price,
       COALESCE(l.on_hand, 0) AS on_hand,
       COALESCE(l.available, 0) AS available
  FROM public.product_variants v
  JOIN public.products p ON p.id = v.product_id AND p.store_id = v.store_id
  LEFT JOIN LATERAL (
    SELECT SUM(on_hand)::int AS on_hand, SUM(available)::int AS available
      FROM public.inventory_levels WHERE variant_id = v.id AND store_id = v.store_id
  ) l ON TRUE;

/**
 * The daily valuation, taken from variant stock.
 *
 * 021 multiplied a product's total by the product's one cost and price, which for a product with
 * options is whichever variant the product row summarises. Same columns as 021; stock-status,
 * dead-stock and top-value figures now count variants, which are what a merchant counts.
 */
CREATE OR REPLACE FUNCTION create_inventory_snapshot(
  p_store_id UUID,
  p_snapshot_date DATE DEFAULT CURRENT_DATE,
  p_created_by UUID DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
  v_snapshot_id UUID;
BEGIN
  INSERT INTO inventory_snapshots (
    store_id, snapshot_date, total_products, total_quantity, total_value,
    total_cost_value, total_retail_value, created_by
  )
  SELECT p_store_id, p_snapshot_date,
         COUNT(DISTINCT vs.product_id),
         COALESCE(SUM(vs.on_hand), 0),
         COALESCE(SUM(vs.on_hand * COALESCE(vs.cost_price, 0)), 0),
         COALESCE(SUM(vs.on_hand * COALESCE(vs.cost_price, 0)), 0),
         COALESCE(SUM(vs.on_hand * vs.price), 0),
         p_created_by
    FROM variant_stock vs
   WHERE vs.store_id = p_store_id AND vs.is_active
  ON CONFLICT (store_id, snapshot_date) DO UPDATE
    SET total_products     = EXCLUDED.total_products,
        total_quantity     = EXCLUDED.total_quantity,
        total_value        = EXCLUDED.total_value,
        total_cost_value   = EXCLUDED.total_cost_value,
        total_retail_value = EXCLUDED.total_retail_value,
        created_at         = CURRENT_TIMESTAMP
  RETURNING id INTO v_snapshot_id;

  UPDATE inventory_snapshots
     SET value_by_category = COALESCE((
           SELECT jsonb_object_agg(category_name, category_value)
             FROM (SELECT COALESCE(c.name, 'Uncategorized') AS category_name,
                          COALESCE(SUM(vs.on_hand * COALESCE(vs.cost_price, 0)), 0) AS category_value
                     FROM variant_stock vs
                     LEFT JOIN categories c ON c.id = vs.category_id AND c.store_id = vs.store_id
                    WHERE vs.store_id = p_store_id AND vs.is_active
                    GROUP BY 1) grouped
         ), '{}'::jsonb),
         quantity_by_category = COALESCE((
           SELECT jsonb_object_agg(category_name, category_quantity)
             FROM (SELECT COALESCE(c.name, 'Uncategorized') AS category_name,
                          COALESCE(SUM(vs.on_hand), 0) AS category_quantity
                     FROM variant_stock vs
                     LEFT JOIN categories c ON c.id = vs.category_id AND c.store_id = vs.store_id
                    WHERE vs.store_id = p_store_id AND vs.is_active
                    GROUP BY 1) grouped
         ), '{}'::jsonb),
         (in_stock_count, low_stock_count, out_of_stock_count, discontinued_count) = (
           SELECT COUNT(*) FILTER (WHERE is_active AND on_hand > low_stock_threshold),
                  COUNT(*) FILTER (WHERE is_active AND on_hand > 0
                                     AND on_hand <= low_stock_threshold),
                  COUNT(*) FILTER (WHERE is_active AND on_hand = 0),
                  COUNT(*) FILTER (WHERE NOT is_active)
             FROM variant_stock WHERE store_id = p_store_id
         ),
         -- Dead stock: on hand, but nothing sold in 90 days.
         (dead_stock_count, dead_stock_value) = (
           SELECT COUNT(*), COALESCE(SUM(vs.on_hand * COALESCE(vs.cost_price, 0)), 0)
             FROM variant_stock vs
            WHERE vs.store_id = p_store_id AND vs.is_active AND vs.on_hand > 0
              AND NOT EXISTS (
                SELECT 1 FROM order_items oi
                  JOIN orders o ON o.id = oi.order_id
                 WHERE o.store_id = vs.store_id
                   AND oi.product_id = vs.product_id
                   -- A line from before variants cannot say which one, so it counts for them all.
                   AND (oi.variant_id = vs.variant_id OR oi.variant_id IS NULL)
                   AND o.created_at >= CURRENT_DATE - INTERVAL '90 days'
                   AND o.status <> 'cancelled')
         ),
         top_products_by_value = COALESCE((
           SELECT jsonb_agg(product_data ORDER BY value DESC)
             FROM (SELECT jsonb_build_object(
                            'product_id', vs.product_id,
                            'variant_id', vs.variant_id,
                            'sku',        vs.sku,
                            'name',       vs.product_name,
                            'value',      vs.on_hand * COALESCE(vs.cost_price, 0),
                            'quantity',   vs.on_hand
                          ) AS product_data,
                          vs.on_hand * COALESCE(vs.cost_price, 0) AS value
                     FROM variant_stock vs
                    WHERE vs.store_id = p_store_id AND vs.is_active AND vs.on_hand > 0
                    ORDER BY value DESC
                    LIMIT 10) top_variants
         ), '[]'::jsonb)
   WHERE id = v_snapshot_id;

  RETURN v_snapshot_id;
END;
$$ LANGUAGE plpgsql;

INSERT INTO public.schema_migrations (version, description)
VALUES ('047', 'Stock, checkout holds, order lines and SKUs belong to the variant')
ON CONFLICT (version) DO NOTHING;

COMMIT;
