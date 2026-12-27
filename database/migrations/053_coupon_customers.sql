-- 053 — whose use of a coupon it is
--
-- A per-customer limit compared addresses as typed, so `me+1@`, `me+2@` and, at Gmail, `m.e@` were three
-- customers with one inbox. One definition, shared by both tables that count uses. The address the shopper
-- typed is still what is stored and what they are written to.

BEGIN;

CREATE OR REPLACE FUNCTION public.coupon_customer_key(p_email TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN host IN ('gmail.com', 'googlemail.com') THEN replace(name, '.', '') || '@gmail.com'
    ELSE name || '@' || host
  END
  FROM (
    SELECT COALESCE(NULLIF(split_part(local, '+', 1), ''), local) AS name, host
      FROM (SELECT lower(trim(split_part(p_email, '@', 1))) AS local,
                   lower(trim(split_part(p_email, '@', 2))) AS host) typed
  ) parts
$$;

CREATE INDEX IF NOT EXISTS coupon_usage_customer_key_idx
  ON public.coupon_usage (coupon_id, public.coupon_customer_key(customer_email));

-- Which address opened the checkout, hashed as in `checkout_reservations.client_key`.
ALTER TABLE public.coupon_reservations ADD COLUMN IF NOT EXISTS client_key VARCHAR(64);

COMMIT;
