-- Migration 049: the last ten published versions of the home page and of every custom page.
--
-- Publishing overwrote the live row, so a bad publish could only be undone by remembering what the
-- shop looked like before. Each publish now also leaves a copy here, in the same transaction, and
-- src/lib/storefront-theme/versions.db.ts keeps the newest ten per subject.
--
-- A subject is either the home page (`page_slug` NULL: theme, sections and menus, which go live
-- together) or one custom page. There is no foreign key from a page's versions to the page, because
-- `store_pages` has a draft row and a published row under one slug; `deletePage` removes them.
--
-- The runner wraps this file in a transaction; no BEGIN/COMMIT.

CREATE TABLE IF NOT EXISTS published_versions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id     UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  page_slug    VARCHAR(160),
  version      INTEGER NOT NULL,
  title        VARCHAR(200),
  theme        JSONB,
  sections     JSONB NOT NULL,
  navigation   JSONB,
  seo          JSONB,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT published_versions_subject_check CHECK (
    CASE WHEN page_slug IS NULL
         THEN theme IS NOT NULL AND navigation IS NOT NULL AND title IS NULL AND seo IS NULL
         ELSE theme IS NULL AND navigation IS NULL AND title IS NOT NULL AND seo IS NOT NULL
    END
  )
);

COMMENT ON TABLE published_versions IS
  'What a storefront looked like at each of its last ten publishes, per home page and custom page.';
COMMENT ON COLUMN published_versions.page_slug IS
  'The custom page this is a version of. NULL for the home page with the theme and menus.';
COMMENT ON COLUMN published_versions.version IS
  'Counts up per subject and is never reused, unlike the live row''s, which restarts after an unpublish.';

-- "The latest ten for this store and subject", and one number per publish.
CREATE UNIQUE INDEX IF NOT EXISTS published_versions_latest_idx
  ON published_versions (store_id, COALESCE(page_slug, ''), version DESC);

-- An image used only in an old version has to survive the media sweep, or restoring that version
-- would bring back a broken picture. This is migration 046's list with `published_versions` added.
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
      UNION ALL SELECT to_jsonb(t)::text FROM published_versions t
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

DROP TRIGGER IF EXISTS claim_referenced_media ON published_versions;
CREATE TRIGGER claim_referenced_media AFTER INSERT OR UPDATE ON published_versions
  FOR EACH ROW EXECUTE FUNCTION claim_referenced_media();

-- What is live today becomes version 1. Otherwise the first bad publish after this deploys would be
-- the only version there is, with nothing to go back to.
INSERT INTO published_versions (store_id, page_slug, version, theme, sections, navigation, published_at)
SELECT t.store_id, NULL, 1, t.theme, t.sections, t.navigation, COALESCE(t.published_at, t.updated_at)
  FROM storefront_themes t
 WHERE t.status = 'published'
   AND NOT EXISTS (SELECT 1 FROM published_versions v
                    WHERE v.store_id = t.store_id AND v.page_slug IS NULL);

INSERT INTO published_versions (store_id, page_slug, version, title, sections, seo, published_at)
SELECT p.store_id, p.slug, 1, p.title, p.sections, p.seo, COALESCE(p.published_at, p.updated_at)
  FROM store_pages p
 WHERE p.status = 'published'
   AND NOT EXISTS (SELECT 1 FROM published_versions v
                    WHERE v.store_id = p.store_id AND v.page_slug = p.slug);
