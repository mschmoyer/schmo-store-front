-- Migration 045: when a subscription stopped being paid for.
--
-- `status` says a merchant is past due but not since when, and Stripe moves one lapse through several
-- statuses (past_due -> unpaid -> canceled). The grace period needs one start date that survives those
-- moves, so it is recorded on the first of them and cleared only when the subscription is good again.
--
-- The backfill starts the clock now, not at the original failure: nobody was told a store could go
-- offline before this existed, so nobody's grace may already be spent when it deploys.
--
-- The runner wraps this file in a transaction; no BEGIN/COMMIT.

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS lapsed_at TIMESTAMPTZ;

COMMENT ON COLUMN subscriptions.lapsed_at IS
  'When payment stopped (past_due, unpaid, paused or canceled). NULL while in good standing. The '
  'grace period in src/lib/billing/grace.ts runs from here.';

UPDATE subscriptions
   SET lapsed_at = NOW()
 WHERE lapsed_at IS NULL
   AND status IN ('past_due', 'unpaid', 'paused', 'canceled');
