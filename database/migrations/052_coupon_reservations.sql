-- 052 — a coupon use promised to a checkout that has not finished
--
-- `coupons.usage_limit` was compared with `used_count` when a cart was priced, but a use was only counted
-- when the order was written. Any number of checkouts could pass the check in between, and all of them kept
-- the discount. This is what `checkout_reservations` is for stock: one row per checkout, same `hold_id`,
-- ignored once it lapses. `src/lib/billing/coupon-holds.ts` owns it.

BEGIN;

CREATE TABLE IF NOT EXISTS public.coupon_reservations (
  hold_id        UUID PRIMARY KEY,
  store_id       UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  coupon_id      UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  customer_email VARCHAR(255) NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  released_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS coupon_reservations_active_idx
  ON public.coupon_reservations (coupon_id, expires_at) WHERE released_at IS NULL;

COMMIT;
