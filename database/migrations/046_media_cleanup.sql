-- Migration 046: know which uploaded images nothing uses any more.
--
-- Removing an image from a product has only ever unlinked it. The bytes stayed in `product_media`
-- for good, and so did every upload whose form was cancelled. Deleting them is only safe with an
-- answer to "does anything still show this?", and images are referenced from a dozen places, most of
-- them as a URL inside text or JSON where no foreign key can help.
--
-- Four pieces:
--
--   * `product_media.unreferenced_since` - when the daily sweep first found the image unused. The
--     grace period in src/lib/media/cleanup.ts runs from here, not from the upload date.
--   * `referenced_media_ids()` - every image mentioned anywhere. It reads whole rows rather than
--     named columns, so a new column on these tables, or a new setting inside a theme, is covered
--     without anyone remembering to come back here. It errs towards keeping: any mention counts,
--     from any store.
--   * `claim_referenced_media()` - a trigger on the same tables. A row that starts mentioning an
--     image takes the lock a foreign key would, so a save and a sweep cannot interleave, and
--     restarts that image's grace period.
--   * `hold_media()` - the same lock for checkout, which gives up rather than wait for long.
--
-- A table that can hold an image and is missing from the lists below would have its images deleted.
-- `database/verify-schema-invariants.js` fails CI when a table that looks like one is unclassified.
--
-- The runner wraps this file in a transaction; no BEGIN/COMMIT.

ALTER TABLE product_media ADD COLUMN IF NOT EXISTS unreferenced_since TIMESTAMPTZ;

COMMENT ON COLUMN product_media.unreferenced_since IS
  'When the media sweep first found nothing using this image. NULL while it is in use.';

CREATE INDEX IF NOT EXISTS product_media_unreferenced_idx
  ON product_media (unreferenced_since) WHERE unreferenced_since IS NOT NULL;

-- Every UUID written in a piece of text. Matching the id rather than `/api/media/<id>` covers foreign
-- key columns, absolute URLs and percent-encoded ones with one rule; an unrelated UUID matches no image.
CREATE OR REPLACE FUNCTION uuids_in(doc TEXT) RETURNS SETOF UUID
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT DISTINCT m[1]::uuid
    FROM regexp_matches(
      doc, '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi') AS m
$$;

-- Tables are named outright so that dropping or renaming one makes the sweep fail, not delete.
CREATE OR REPLACE FUNCTION referenced_media_ids() RETURNS SETOF UUID
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT media.id
    FROM (
      SELECT to_jsonb(t)::text AS doc FROM products t
      UNION ALL SELECT to_jsonb(t)::text FROM product_variants t
      UNION ALL SELECT to_jsonb(t)::text FROM product_option_values t
      UNION ALL SELECT to_jsonb(t)::text FROM categories t
      UNION ALL SELECT to_jsonb(t)::text FROM stores t
      UNION ALL SELECT to_jsonb(t)::text FROM store_config t
      UNION ALL SELECT to_jsonb(t)::text FROM store_pages t
      UNION ALL SELECT to_jsonb(t)::text FROM storefront_themes t
      UNION ALL SELECT to_jsonb(t)::text FROM blog_posts t
      UNION ALL SELECT to_jsonb(t)::text FROM order_items t
      UNION ALL SELECT to_jsonb(t)::text FROM checkout_sessions t
      UNION ALL SELECT to_jsonb(t)::text FROM notification_templates t
      UNION ALL SELECT to_jsonb(t)::text FROM job_queue t
      UNION ALL SELECT to_jsonb(t)::text FROM onboarding_sessions t
      UNION ALL SELECT to_jsonb(t)::text FROM global_config t
      UNION ALL SELECT to_jsonb(t)::text FROM users t
    ) AS holders
    CROSS JOIN LATERAL uuids_in(holders.doc) AS mentioned(id)
    JOIN product_media media ON media.id = mentioned.id
$$;

-- Only newly added mentions are claimed: one the row already had is visible to the sweep, and
-- re-locking it would put a write on the image every time a checkout moved a product's stock.
CREATE OR REPLACE FUNCTION claim_referenced_media() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  added UUID[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(id) INTO added FROM (
      SELECT uuids_in(to_jsonb(NEW)::text) AS id
      EXCEPT
      SELECT uuids_in(to_jsonb(OLD)::text)
    ) AS fresh;
  ELSE
    SELECT array_agg(id) INTO added FROM uuids_in(to_jsonb(NEW)::text) AS id;
  END IF;

  IF added IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM 1 FROM product_media WHERE id = ANY (added) ORDER BY id FOR KEY SHARE;

  UPDATE product_media SET unreferenced_since = NULL
   WHERE id IN (
     SELECT id FROM product_media
      WHERE id = ANY (added) AND unreferenced_since IS NOT NULL
      ORDER BY id FOR NO KEY UPDATE
   );
  RETURN NULL;
END
$$;

-- Which of these images exist, locked until the transaction ends so they cannot be deleted before it.
--
-- For checkout, where an order matters more than its thumbnail. A delete in progress is normally over in
-- milliseconds, so it is waited for, but only briefly: after that, any image still being deleted is left
-- out of the answer. The timeout is set on the function so that it ends with the function, and cannot
-- cut short some other wait later in the order.
CREATE OR REPLACE FUNCTION hold_media(ids UUID[]) RETURNS UUID[]
LANGUAGE plpgsql SET lock_timeout = '2s' AS $$
DECLARE
  held UUID[];
BEGIN
  BEGIN
    SELECT array_agg(id) INTO held FROM (
      SELECT id FROM product_media WHERE id = ANY (ids) ORDER BY id FOR KEY SHARE
    ) AS locked;
  EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
    SELECT array_agg(id) INTO held FROM (
      SELECT id FROM product_media WHERE id = ANY (ids) ORDER BY id FOR KEY SHARE SKIP LOCKED
    ) AS locked;
  END;
  RETURN COALESCE(held, '{}');
END
$$;

DO $$
DECLARE
  holder TEXT;
BEGIN
  FOREACH holder IN ARRAY ARRAY[
    'products', 'product_variants', 'product_option_values', 'categories', 'stores', 'store_config',
    'store_pages', 'storefront_themes', 'blog_posts', 'order_items', 'checkout_sessions',
    'notification_templates', 'job_queue', 'onboarding_sessions', 'global_config', 'users'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS claim_referenced_media ON public.%I', holder);
    EXECUTE format(
      'CREATE TRIGGER claim_referenced_media AFTER INSERT OR UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION claim_referenced_media()', holder);
  END LOOP;
END
$$;
