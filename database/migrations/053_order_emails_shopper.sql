-- 053 — whether an order's shopper is sent email about it
--
-- True for everything bought through a checkout. An order a merchant adds by hand emails nobody unless they
-- ask for it, and that has to hold for the "shipped" email weeks later as well as the confirmation.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS emails_shopper BOOLEAN NOT NULL DEFAULT TRUE;

COMMIT;
