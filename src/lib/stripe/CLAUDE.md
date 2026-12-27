# Stripe / Payments Integration

Scope: `src/lib/stripe/**`, `src/lib/billing/**`, `src/app/api/checkout/**`,
`src/app/api/billing/**`, `src/app/api/connect/**`, `src/app/api/webhooks/stripe`.

Read this before changing anything in that surface. `docs/payments.md` is the longer narrative
companion — the *why* behind the offer design, the integer-cent arithmetic, and the Stripe CLI
walkthrough. This file is the working contract: rules, the full API map, and what not to touch.

## The one idea that matters

There are **two entirely separate money flows**. They share exactly two things: one webhook endpoint
and one idempotency ledger. Everything else — Stripe mode, Stripe account, tables, entry points — is
deliberately kept apart. Do not merge a code path across them.

| | **Flow A — platform billing** | **Flow B — storefront checkout** |
|---|---|---|
| Who pays | The merchant | A shopper |
| Who gets paid | RebelShops | **The merchant** |
| Stripe mode | `subscription` | `payment` |
| Stripe account | Platform | Platform, charging **on behalf of** the merchant's connected account |
| Entry point | `POST /api/billing/checkout` | `POST /api/checkout/session` |
| Tables | `billing_customers`, `subscriptions` | `payment_accounts`, `checkout_sessions`, `orders`, `order_items` |
| Shared | `POST /api/webhooks/stripe`, `webhook_events` | ditto |

## Rules

1. **Money is computed on the server, always.** A `price` in a request body is ignored. Every total
   is derived from the `products` table by `repriceCart`, and `assertStripeAmountMatches` asserts
   the amount Stripe will charge equals the server total before the session is created. If you add
   a field a client can send that influences a total, you have introduced a pricing exploit.
2. **All money is integer cents in this codebase.** Convert at the boundary with
   `billing/money.ts`. Never do float arithmetic on money. (Note the asymmetry: ShipStation V2 money
   fields are decimal *dollars* — that conversion belongs in `src/lib/shipstation/`, not here.)
3. **Read the raw body before anything else in the webhook.** `await request.text()` first, because
   Stripe signs the exact bytes it sent. Never parse, log or middleware the body ahead of
   `constructStripeEvent`.
4. **Claim before you act.** Every event goes through `claimWebhookEvent` before any side effect. A
   repeat delivery must be a no-op.
5. **Unknown events return 200.** Stripe retries non-2xx. Acknowledge and ignore anything not in
   `HANDLED_EVENT_TYPES`.
6. **Never import the Stripe SDK at module scope for its side effects.** The app must build and
   render with no Stripe env vars set at all. Get a client from `getStripe()` (throws a typed
   `StripeNotConfiguredError`) or `tryGetStripe()` (returns `null`, so the UI can degrade to
   "payments not configured"). Every route in this surface must survive a missing key.
7. **Never hardcode a Stripe object id.** Product, price and coupon are resolved-or-created by
   `ensurePlatformPlan()` — env var, then lookup key / metadata search, then create. No id belongs
   to somebody's test account.
8. **Never let `STRIPE_API_VERSION` float.** It is pinned to match the `stripe@22.x` typings so the
   shapes the types describe are the shapes the API returns. Bumping it is a reviewed change.
9. **`server-only.ts` guards the boundary.** `assertServerOnly` exists because a secret key reaching
   a client bundle is unrecoverable. Do not route around it.
10. **Keep `HANDLED_EVENT_TYPES` and the event matrix in `docs/payments.md` in sync.** They drift
    silently otherwise.
11. **Never set `max_redemptions` on a platform signup coupon's Stripe object.** The
    `platform_coupon_redemptions` ledger is the cap; Stripe only prices. A second counter there
    would drift from ours the first time a checkout session is abandoned after the discount attached.
12. **A platform signup coupon's economics are immutable the instant it has a `stripe_coupon_id`.**
    Stripe coupons cannot be edited, so `percentOff` / `durationMonths` / `collectPaymentMethod` are
    refused by `updatePlatformCoupon()` in every patch, not merely after the first redemption. Fix a
    pre-redemption typo by deactivating the row and creating a new code — never by patching the row
    Stripe already resolved.

## How the pieces fit

```
Flow A — platform billing ───────────────────────────────────────────────────
  /admin/billing → POST /api/billing/checkout { couponCode? }
      → ensurePlatformPlan()            product + price + one-time intro price + intro coupon
      → resolve one discount, highest first:
            couponCode in this request  → ensureStripeCouponFor() (lazy resolve-or-create)
            coupon already attributed   → resolveActiveClaim()
            neither                     → the intro coupon and its one-time $1 line
      → stripe.checkout.sessions.create (mode: 'subscription', discounts: [{coupon}])
      → merchant pays on Stripe
      → webhook: checkout.session.completed  → subscriptions (mirror)
                                              → platform coupon? attributed → redeemed
                webhook: customer.subscription.* / invoice.*  → subscriptions (mirror)
  POST /api/billing/portal → stripe.billingPortal.sessions.create  (card, invoices, cancel)
  GET  /api/billing/status → plan, price now, price later, next charge, which discount, configured?

Flow B — storefront checkout ────────────────────────────────────────────────
  /store/<slug>/checkout
      → POST /api/checkout/quote     server-authoritative preview, creates nothing
      → POST /api/checkout/session   repriceCart → stock check → coupon → totals
            total > 0  → stripe.checkout.sessions.create (mode: 'payment')
                         + on_behalf_of / transfer_data.destination (always; refused without it)
                         + application_fee_amount
                         → checkout_sessions row (server-priced snapshot)
            total == 0 → no Stripe at all; order written here, synchronously
                         (then after(): drain the store's job_queue, as below)
      → shopper pays
      → webhook: checkout.session.completed → createPaidOrder()
            orders + order_items + inventory movement, one transaction
            → enqueueOrderPush() after commit (ShipStation; no-op without an integration)
      → after() the 200: drainStoreQueue(storeId) — new orders only, never on a redelivery
      → /store/<slug>/order-success → GET /api/checkout/confirm?session_id=...
            resolves against our tables, never the query string

Connect (payouts to merchants) ──────────────────────────────────────────────
  POST /api/connect/onboard  → accounts.create (Express) + accountLinks.create
  GET  /api/connect/return   ← Stripe redirect; refreshes and redirects into admin
  GET  /api/connect/refresh  ← Stripe redirect when a link expired; mints a new one
  GET  /api/connect/status   → local mirror, refreshed from Stripe when configured
  webhook: account.updated   → payment_accounts (capabilities are the only truth)
```

## Module map

| File | Owns | Do not |
|---|---|---|
| `stripe/client.ts` | Lazy SDK singleton, pinned API version, `isStripeConfigured`, typed not-configured error. | Construct `new Stripe(...)` anywhere else. Let the version float. |
| `stripe/server-only.ts` | The client-bundle guard. | Route around it. |
| `stripe/products.ts` | `PLATFORM_PLAN` definition, `ensurePlatformProduct`. | Hardcode ids. |
| `stripe/prices.ts` | Resolve-or-create for both prices and the intro coupon; `ensurePlatformPlan`. | Assume the objects exist. |
| `stripe/discounts.ts` | One-time `duration: 'once'`, `max_redemptions: 1` coupons for storefront discounts. | Reuse a coupon across sessions. |
| `stripe/platform-coupons.ts` | Resolve-or-create for one platform signup coupon (flow A, `docs/plans/platform-coupons.md`): `ensureStripeCouponFor`, `describeStripeCouponFor`, `deriveSubscriptionParams`. | Set `max_redemptions` on the Stripe object — the redemption ledger enforces the cap. Reuse a coupon whose economics disagree with its row — throw instead. |
| `stripe/connect.ts` | Express account create, account/dashboard links, capability summary. | Treat "returned from onboarding" as "onboarded" — read capabilities. |
| `stripe/webhooks.ts` | Raw-body read, signature construction, handler dispatch, `HANDLED_EVENT_TYPES`. | Read the payload before the signature verifies. |
| `billing/auth.ts` | `requireMerchant` — the session gate for every billing/connect **API** route. The two browser-redirect routes (`/api/connect/return`, `/api/connect/refresh`) cannot use it and deliberately trust nothing. | Skip it on an API route. Trust a redirect as proof of anything. |
| `billing/money.ts` | Cents conversion and formatting. | Do money math outside it. |
| `billing/cart.ts` | `repriceCart`: settles every line to one variant, then prices it. The server's pricing truth. | Trust a client price. Pick a variant for a shopper who did not name one. |
| `billing/reservations.ts` | Holding units while a shopper pays: `holdStock`, `releaseHold`, `abandonHold`, `lockProducts`. A hold lasts the session (60 minutes) plus 10, and lapses by the clock with no job. | Take a stock lock before the product lock. |
| `billing/cart-pricing.ts` | Subtotal/shipping/tax, Stripe line items, `assertStripeAmountMatches`. | Let a total reach Stripe unasserted. |
| `billing/coupon-holds.ts` | Claiming one use of a limited coupon, inside `holdStock`'s transaction, so it lapses and is released with the hold. | Check a limit by reading `used_count` alone: open checkouts count too. Compare customers by raw address: use `coupon_customer_key` (migration 053). |
| `billing/coupons.ts` | Storefront coupon validation and discount arithmetic. | |
| `billing/intro-offer.ts` | The $1 total for 3 months → $19.99 offer, in integer cents. | Re-derive the numbers inline. |
| `billing/checkout-sessions.ts` | The server-priced snapshot the webhook consumes. | Recompute prices in the webhook. |
| `billing/orders.ts` | `createPaidOrder` — order + items + inventory, one transaction. A paid order that came up short, or whose variant was deleted or changed SKU, is written and held (`fulfillment_hold_reason`). `recordRefund`. | Split it across transactions. Throw because of stock: the money has moved. |
| `billing/manual-orders/` | Orders a merchant adds by hand (`orders.source = 'manual'`): priced from the database, written once from a stored preview, always held. **No money passed through us**: `payment_provider` is `external`, and `/platform` figures leave them out. | Take a unit price from a caller. Refund or cancel one through Stripe. |
| `billing/payment-accounts.ts` | Connect mirror, `computeApplicationFeeCents`. `ensurePaymentAccount` creates at most one account per store. | Create or save an account any other way. |
| `billing/subscriptions.ts` | Subscription mirror, `isEntitled`, invoice outcomes. `readIntroDiscount` also resolves an unexpanded coupon id against `platform_coupons` before giving up — see "The intro offer" gap below. | |
| `billing/webhook-events.ts` | The idempotency ledger: claim / handled / failed. | Act before claiming. |
| `billing/platform-coupons.ts` | The pure signup-coupon model (flow A, `docs/plans/platform-coupons.md` §2): normalisation, `describePlatformCoupon`, `isRedeemable`, `requiresPaymentMethod`, `computeDiscountedPriceCents`/`computeDiscountEndsAt`. No Stripe, no database — same shape as `intro-offer.ts`. | Re-derive this arithmetic inline anywhere else, including `/pricing`. |
| `billing/coupon-codes.ts` | Signup-code generation: `node:crypto`'s `randomInt` (never `Math.random`), an alphabet with `0/O/1/I/L` removed (~4.95 bits/char — documented rather than rounded up to a flattering 5). | |
| `billing/coupon-windows.ts` | The three window constants — `PLATFORM_CLAIM_RESERVATION_DAYS`, `PLATFORM_DISCOUNT_WARNING_DAYS`, `PLATFORM_DISCOUNT_GRACE_DAYS` — in a module with zero imports, so a client component (the dashboard's reservation banner) can read them without dragging in `pg` via `coupon-claims.ts`. `coupon-claims.ts` and `discount-notice.ts` re-export from here under their historical names. | Duplicate one of these three numbers anywhere, with or without a comment pointing back here. |
| `billing/grace.ts` | The grace period: which statuses are a lapse, when a store goes offline, who may subscribe again. | Import the database here; client components use it. |
| `billing/discount-notice.ts` | The `/admin` / `/admin/billing` free-window alert ladder as one pure function, `resolveDiscountNotice(discountEndsAt, hasPaymentMethod, now, status)` — plan §5.1/§5.2. Never produces a grace state with a card on file: Stripe's own dunning is that grace. | Fold the reservation clock (`attributed_at`) into this — it only ever reads `discount_ends_at`. |
| `billing/coupon-claims.ts` | The platform-coupon claim lifecycle (flow A, `docs/plans/platform-coupons.md` §6): `attributeCoupon`, `markRedeemed`, `releaseClaim`, `releaseExpiredClaims`, `resolveActiveClaim`, `backfillStoreId`. | Write `platform_coupon_redemptions.status` anywhere else. |
| `webhooks/stripe/_lib/platform-coupon-redemption.ts` | Redemption close-out: reads a platform coupon off a subscription's discount (falling back to `coupons.retrieve` when it arrives unexpanded) and calls `coupon-claims.ts`'s `markRedeemed`. Called from `checkout.session.completed`'s platform-billing branch only — see "Platform signup coupons" below for why not `customer.subscription.created`. | Throw. Every failure is caught and reported as a typed outcome — a coupon problem must never fail the webhook. |

## Outbound API surface (Stripe SDK)

Every call in the codebase, and where it lives:

| Call | Module | Flow |
|---|---|---|
| `products.search` / `products.retrieve` / `products.create` | `stripe/products.ts` | A |
| `prices.list` / `prices.retrieve` / `prices.create` | `stripe/prices.ts` | A |
| `coupons.retrieve` / `coupons.create` | `stripe/prices.ts` (intro, repeating) | A |
| `coupons.create` | `stripe/discounts.ts` (one-time, storefront) | B |
| `coupons.retrieve` / `coupons.create` | `stripe/platform-coupons.ts` (signup coupon, repeating/forever) | A |
| `coupons.retrieve` | `webhooks/stripe/_lib/platform-coupon-redemption.ts` (fallback when a subscription's discount arrives as an unexpanded coupon id) | A |
| `customers.create` | `api/billing/checkout/route.ts` | A |
| `checkout.sessions.create` | `api/billing/checkout/route.ts` (mode `subscription`, carrying at most one discount — a platform coupon, or the intro offer on a first subscription) | A |
| `checkout.sessions.create` | `api/checkout/session/route.ts` (mode `payment`) | B |
| `checkout.sessions.retrieve` | `api/checkout/confirm/route.ts` | B |
| `subscriptions.retrieve` | `api/webhooks/stripe/route.ts` (two handlers) | A |
| `subscriptions.list` | `api/billing/checkout/route.ts`, `api/billing/status/route.ts` (now with `expand: ['data.discounts']` — see "The intro offer" below) | A |
| `billingPortal.sessions.create` | `api/billing/portal/route.ts` | A |
| `paymentMethods.list` | `api/billing/coupon/notice/route.ts` (card-on-file check, for the `/admin` alert ladder) | A |
| `accounts.create` / `accounts.retrieve` / `accounts.createLoginLink` | `stripe/connect.ts` | Connect |
| `accountLinks.create` | `stripe/connect.ts` | Connect |
| `webhooks.constructEvent` | `stripe/webhooks.ts` | both |

That is the complete list. Every other module in this surface reaches Stripe through one of these,
or not at all — `billing/checkout-sessions.ts`, for instance, only reads and updates our own
snapshot rows, and never calls Stripe.

## Inbound API surface (ours)

| Method | Route | Auth | Purpose |
|---|---|---|---|
| POST | `/api/webhooks/stripe` | Stripe signature | The only webhook endpoint, for both flows. |
| POST | `/api/billing/checkout` | `requireMerchant` | Subscription Checkout Session carrying exactly one discount: an optional `couponCode` in the request, else a coupon already attributed to this user, else the intro coupon. |
| POST | `/api/billing/coupon/preview` | `requireMerchant`, rate-limited (20 / 10 min / user) | Validate and describe a platform coupon code. **Writes nothing** — a preview that consumed a single-use code would burn it on a typo-and-retry. |
| GET | `/api/billing/coupon/notice` | `requireMerchant` | Which of the two coupon clocks ("Platform signup coupons" below) the merchant's live claim is on, plus card-on-file, for the `/admin` alert ladder. Read-only. |
| POST | `/api/billing/portal` | `requireMerchant` | Billing Portal URL. Cancellation happens entirely in Stripe. |
| GET | `/api/billing/status` | `requireMerchant` | Plan, price now, price later, next charge, `configured`, and now *which* discount is live — a platform coupon by name, or the intro offer. Never throws on a missing key. |
| POST | `/api/checkout/quote` | public | Server-authoritative pricing preview. Same logic as `session`, creates nothing. |
| POST | `/api/checkout/session` | public | The storefront charge. Free carts complete here without Stripe. |
| GET | `/api/checkout/confirm?session_id=` | public | Resolves the session against our tables; consults Stripe only to tell "paid, webhook pending" from "never paid". |
| POST | `/api/connect/onboard` | `requireMerchant` | Create/reuse the Express account, mint a fresh Account Link. |
| GET | `/api/connect/status` | `requireMerchant` | Payout capability, refreshed from Stripe when configured. |
| GET | `/api/connect/return` | browser redirect (no bearer) | Post-onboarding landing. Refreshes, then redirects into admin. |
| GET | `/api/connect/refresh` | browser redirect (no bearer) | Account Links are single-use; mints a replacement. |

`/api/connect/return` and `/api/connect/refresh` are browser navigations, so they cannot require the
bearer token the API routes use. That is intentional; neither one trusts its own invocation as proof
of anything.

Not in this table because they never call Stripe: `GET /join/[code]` (sets the signup cookie),
`/api/platform/coupons*` (the operator console's CRUD), and the coupon attribution on
`POST /api/onboarding/account` / `POST /api/onboarding/store`. Out of this file's declared scope —
see `docs/platform-admin.md` and `docs/plans/platform-coupons.md` §9 for their full route tables.

## Webhook events

Handled (`HANDLED_EVENT_TYPES` in `stripe/webhooks.ts`). Everything else → 200, ignored.

| Event | Flow | Effect |
|---|---|---|
| `checkout.session.completed` | both | Branches first: `metadata.flow === 'platform_billing'` or `mode === 'subscription'` → sync the subscription, then — via `webhooks/stripe/_lib/platform-coupon-redemption.ts` — close out a platform signup coupon's redemption (`attributed → redeemed`, `docs/plans/platform-coupons.md` §6) when the subscription carries one, and return. Otherwise flow B — requires `payment_status === 'paid'`, then `createPaidOrder` writes order, items and the inventory movement in one transaction. |
| `checkout.session.expired` | B | Marks the `checkout_sessions` row expired. |
| `customer.subscription.created` / `.updated` | A | `upsertSubscriptionFromStripe`. |
| `customer.subscription.deleted` | A | `markSubscriptionCanceled`. |
| `invoice.paid` / `invoice.payment_failed` | A | `recordInvoiceOutcome`. |
| `account.updated` | Connect | `syncPaymentAccount`, which re-reads the account under a row lock. Never store the payload: events arrive out of order. |
| `charge.refunded` | B | `recordRefund`. Does **not** restock inventory. |

## The intro offer

**$1 in total** for 3 months, then $19.99/month. A **repeating Coupon** (`percent_off: 100`,
`duration_in_months: 3`, `applies_to` the plan's product only) on a `unit_amount: 1999` monthly price,
plus a **one-time $1 price on a product of its own**. `introCheckoutItems()` returns both, because
either alone charges the wrong amount. Not a subscription schedule: `docs/payments.md` §1 says why.

**Until 3.29.1 the coupon was $18.99 off and charged $1 three times**, while the site promised $1 in
total. Merchants on that coupon (`LEGACY_INTRO_COUPON_ID`) keep it, and are shown what it charges.

Constants live in `billing/intro-offer.ts` (`PLATFORM_LIST_AMOUNT_CENTS`,
`PLATFORM_INTRO_TOTAL_CENTS`, `PLATFORM_INTRO_MONTHS`). Derive from those in code; never inline a
literal. The figures above are documentation, and will go stale before the constants do.

**A platform signup coupon replaces this offer outright** rather than stacking with it — see
"Platform signup coupons" below. `readIntroDiscount()` (`billing/subscriptions.ts`) used to write
`intro_ends_at = NULL` for any coupon that was not the one well-known intro coupon, because its
unexpanded-coupon branch treated an unrecognised string id as "no discount" rather than looking it
up. It now checks `platform_coupons.stripe_coupon_id` before giving up, and `GET
/api/billing/status` expands `discounts` on every subscription read so the string branch is hit far
less often in the first place. Fixed as part of the coupon work, not a coupon-only bug: any future
coupon type reaching this function unexpanded would have hit it too.

## Platform signup coupons

Flow A only — `docs/plans/platform-coupons.md` is the spec, `docs/payments.md` §8 is the longer
narrative. This section is the contract: what a change here must not break.

* **Resolved lazily, once, keyed on our UUID.** `ensureStripeCouponFor()` creates a coupon's Stripe
  object the first time it is actually used at `POST /api/billing/checkout` — never when an operator
  creates the row in `/platform/coupons`. A deterministic id derived from the row's UUID makes a
  retry idempotent, and a coupon deleted out from under us in the Stripe dashboard is recreated
  rather than wedging the feature.
* **Immutable per rule 12 above** — stricter than `docs/plans/platform-coupons.md`'s original
  "immutable after the first redemption," corrected once the code shipped this way.
* **`collect_payment_method: false` becomes `payment_method_collection: 'if_required'`**, and only
  changes anything at `percent_off = 100` — a partial discount still owes something today and Stripe
  collects a card regardless. `requiresPaymentMethod()` (`billing/platform-coupons.ts`) is the one
  place that answers "will Checkout ask for a card", and `/pricing` calls it too so a `/join` link's
  promise and the price quoted before signup never disagree.
* **The redemption ledger has three states — `attributed` → `redeemed`, or → `released`** — owned
  entirely by `billing/coupon-claims.ts`. `redeemed` is terminal: `releaseClaim()` refuses to release
  a redeemed claim, because that would misrepresent money that already moved as a reservation that
  quietly expired. The daily sweep (`GET /api/cron/coupon-sweep`, `vercel.json`) only ever releases
  claims still `attributed` past `PLATFORM_CLAIM_RESERVATION_DAYS`.
* **Two clocks, two constants, never one.** `PLATFORM_CLAIM_RESERVATION_DAYS` (from `attributed_at`)
  decides when an unconverted reservation frees its seat; `PLATFORM_DISCOUNT_WARNING_DAYS` /
  `PLATFORM_DISCOUNT_GRACE_DAYS` (from `discount_ends_at`) decide when and how long `/admin`'s alert
  ladder speaks up. All three live in `billing/coupon-windows.ts`, which imports nothing, precisely so
  a client component can read them without pulling `pg` in through `coupon-claims.ts`.
* **`checkout.session.completed` closes the redemption, not `customer.subscription.created`.**
  Stripe fires both for a new subscription; the close-out rides the handler that already retrieves
  the subscription with `expand: ['discounts']` and already resolves `owner_id` from session
  metadata, so it costs no extra Stripe call and cannot disagree with the subscription mirror about
  whose subscription this is. `customer.subscription.updated` is never wired to it — `markRedeemed`
  is a no-op on an already-`redeemed` claim, so there is nothing to gain by calling it again on every
  renewal.
* **The coupon ladder is messaging only.** `resolveDiscountNotice()` never returns a grace state
  with a card on file (Stripe's own dunning already is the grace, and `isEntitled()` already counts
  `past_due` as entitled). `billing/grace.ts` is what takes an unpaid storefront offline.

## Lapsed subscriptions

`subscriptions.lapsed_at` starts a 14-day grace period; then `publicStoreSql`
(`database/public-store.ts`) hides the store. **Every public query on `stores` must use it**, never a
hand-written `is_active AND is_public`. Never close admin or billing: that is where a merchant pays.
A second subscription is refused, and the intro offer limited to the first, from Stripe's own list
of subscriptions rather than our mirror. See `docs/payments.md`, "When a merchant stops paying".

## Connect and fees

Storefront charges settle to the merchant via `on_behalf_of` + `transfer_data.destination`. The
platform take is `application_fee_amount`, computed by `computeApplicationFeeCents` from the store's
`payment_accounts.application_fee_bps` (default from `STRIPE_APPLICATION_FEE_BPS`), clamped so the
fee can never exceed the charge.

When a store has no connected account with charges enabled, a paid checkout is **refused**
(`PAYMENTS_NOT_CONNECTED`, from `billing/payment-readiness.ts`). Never reintroduce a platform-direct
fallback: it charged shoppers into RebelShops' own account.

## Free ($0) orders

A cart that prices to zero — a free product, or a coupon covering the cart plus free shipping —
never touches Stripe. The order is written synchronously in `POST /api/checkout/session` and the
shopper goes straight to confirmation. This path deliberately ignores whether the store has
connected a payment account: refusing a giveaway because nobody wired up card processing is a bug,
not a safeguard.

A non-zero total below Stripe's $0.50 minimum is a different case and still returns
`AMOUNT_TOO_SMALL`.

## Data model

| Table | Flow | Role |
|---|---|---|
| `billing_customers` | A | Store owner → Stripe Customer. |
| `subscriptions` | A | Mirror of the platform subscription. `status` drives `isEntitled`. |
| `payment_accounts` | Connect | Per-store connected account, capabilities, `application_fee_bps`. |
| `checkout_sessions` | B | Server-priced snapshot the webhook consumes instead of recomputing. |
| `orders` / `order_items` | B | Written by `createPaidOrder`, one transaction with the inventory movement. |
| `webhook_events` | both | Idempotency ledger. `event_id` unique; duplicate delivery is a no-op. |
| `coupons` | B | Storefront discount codes, converted to one-time Stripe Coupons at checkout. |
| `platform_coupons` | A | The operator's signup offers, migration `042_platform_coupons.sql`. `stripe_coupon_id` is the only Stripe fact on the row, filled in lazily. Not a Stripe mirror otherwise — this table is the truth for eligibility and counting, Stripe is the truth for money. |
| `platform_coupon_redemptions` | A | The claim ledger: `attributed` / `redeemed` / `released`, one live claim per user, `ON DELETE RESTRICT` on the coupon. `discount_ends_at` here (not on `subscriptions`) is what `discount-notice.ts` and `/api/billing/coupon/notice` read. |

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `STRIPE_SECRET_KEY` | For any payment | Absent → every route degrades to "not configured", nothing throws. |
| `STRIPE_WEBHOOK_SECRET` | For webhooks | Per-endpoint, per-environment. Use the value Stripe shows for that endpoint. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Not functionally required today | The flow is redirect-based Checkout, so nothing publishable-key-dependent runs in the browser. Only `isStripePubliclyConfigured()` reads it, and that helper is exported but currently uncalled. Reserved for an embedded-Elements path that is not built. |
| `STRIPE_PLATFORM_PRODUCT_ID` | Optional | Pins the product instead of resolving it. |
| `STRIPE_PLATFORM_PRICE_ID` | Optional | Pins the price. |
| `STRIPE_INTRO_COUPON_ID` | Optional | Pins the intro coupon; defaults to `rebelshops-intro-1usd-total`. The retired `rebelshops-intro-3mo` is ignored. |
| `STRIPE_APPLICATION_FEE_BPS` | Optional | Default platform take rate in basis points. |
| `NEXT_PUBLIC_APP_URL` | Yes | Success/cancel/return URLs. |

## Testing

- `src/lib/stripe/__tests__/webhooks.test.ts` — signature, dispatch, unknown-event handling.
- `src/lib/stripe/__tests__/connect.test.ts` — `business_profile.url` omitted for non-resolvable
  origins, `deriveOnboardingStatus` lifecycle ordering, and the `next=` return-path allowlist. All
  three cover bugs that reached production and were only found by running a real onboarding.
- `src/lib/billing/__tests__/` — `cart`, `cart-pricing`, `coupons`, `intro-offer`, `webhook-events`,
  `subscriptions` (the `readIntroDiscount` fix), and the platform-coupon model: `platform-coupons`,
  `coupon-codes`, `coupon-claims`, `discount-notice`.
- `src/lib/stripe/__tests__/platform-coupons.test.ts` — `ensureStripeCouponFor` resolve-or-create,
  the economics-disagreement throw, `deriveSubscriptionParams`'s `if_required` branch.
- `src/app/api/billing/coupon/preview/__tests__/decide.test.ts`, `src/app/api/webhooks/stripe/__tests__/route.test.ts`
  (redemption close-out, including duplicate delivery as a no-op), `src/app/api/cron/coupon-sweep/__tests__/`
  and `src/app/api/cron/_lib/__tests__/coupon-sweep-job.test.ts`.
- `src/components/admin/__tests__/DiscountNoticeAlert.test.tsx`,
  `CouponReservationBanner.test.tsx` — the two clocks rendered, not just computed.
- Local end-to-end with the Stripe CLI: `docs/payments.md` §6 has the full script, including the
  idempotency proof (resend one event id twice; expect `{"received":true,"duplicate":true}` and
  exactly one order).
- Test card `4242 4242 4242 4242`, any future expiry, any CVC.

## Known gaps

Re-verified against the code, and kept in step with `docs/payments.md` §9. Struck-through entries
have since been fixed and are kept so the list reads as history.

- **Tax is always zero.** `computeTaxCents()` returns `0`. Nothing computes, collects or remits tax.
- **Shipping is a flat placeholder.** Three hardcoded rates, free standard over $50. No live rates,
  no weight or destination sensitivity.
- **US-only checkout.** US states + 5-digit ZIP; Connect accounts default to `country: 'US'`.
- ~~No fulfilment hand-off~~ — **wired.** `createPaidOrder` enqueues the ShipStation push after its
  transaction commits, and both order-writing routes drain the store's queue in `after()`
  (`scheduleStoreDrain`, `src/lib/services/afterResponse.ts`) — there is no frequent queue cron any
  more, so a route that enqueues must drain. The drain is post-response: it can never fail or slow
  the webhook's 200.
- **No refund UI.** `charge.refunded` is recorded when a refund is issued from the Stripe dashboard;
  there is no in-app way to issue one, and a refund does not restock.
- ~~No entitlement enforcement~~ — **fixed** for lapsed subscriptions. A merchant who never subscribes
  still keeps a live storefront.
- **Async payment methods unmodelled.** No handler for
  `checkout.session.async_payment_succeeded` / `_failed`, so a delayed method would complete
  checkout without producing an order.
- **Stock is checked, not reserved.** Verified at session creation and re-checked under a row lock
  in the order transaction, but not held during the Stripe redirect. Two shoppers can race for the
  last unit; the loser's payment succeeds, the order write fails loudly, the event lands `failed`
  in `webhook_events` for an operator. There is no automatic refund.
- **Single subscription per owner; no proration or plan changes.** One plan, one store per merchant.
- **A platform coupon cannot be applied to an already-active subscription.** It attaches at
  subscribe time only; discounting someone already paying would need `subscriptions.update` with a
  discount and a proration decision.
- **A no-card coupon's only route to a payment method is the `/admin` banner, and there is no email
  behind it.** A merchant who never signs in during the last 30 days of a no-card coupon's window is
  never told, and the subscription lapses into unpayable dunning silently. See "Platform signup
  coupons" above and `docs/plans/platform-coupons.md` §13.
- ~~Free orders are rejected~~ — **fixed.** See [Free ($0) orders](#free-0-orders).
- ~~The storefront coupon validate route joins a dropped `discounts` table~~ — **fixed.**
  `POST /api/store/[storeId]/coupons/validate` no longer references it.
