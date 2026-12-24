# Plan: one account, many stores

**Status:** proposed 2026-12-24. Nothing is built.

**Goal:** a merchant runs several stores from one sign-in, switches between them in one click, and can
reuse a ShipStation or Stripe connection they already have. They hold one plan, which decides features,
and pay for each store.

---

## 1. The shape of it

| Piece | Decision |
|---|---|
| Account | The user. No organizations or teammates yet |
| Current store | Chosen per browser tab, checked against ownership on every request |
| Bill | One Stripe subscription per account. Quantity = number of open stores |
| Plan | On the subscription, so it covers every store. Basic or Pro |
| Integrations | Each store keeps its own row. "Use the connection from …" fills it from another store |
| Assistants (MCP) | A connection lists the stores it may touch. It never follows the web switcher |

**Most of this already fits.** `stores.owner_id` allows many stores, subscriptions and Stripe customers
belong to the owner, and an unpaid account already takes all of its stores offline. What assumes one store:

| Where | Assumes |
|---|---|
| `auth/session.ts` | The session's store is the owner's oldest |
| `admin/integrations/shipstation/route.ts` and `/test` | Look up the oldest store themselves. After a switch they would save store B's key onto store A |
| `onboarding_sessions` | One setup run per user, by unique index |
| `payment_accounts` | A Stripe account belongs to one store, by unique constraint |
| `billing/checkout` | `quantity: 1`, always |
| `subscriptions.ts` | `plan_key` is written once and never updated, so a plan change would not register |
| `platform/customers.ts` | Joins subscriptions on `store_id`, so a second store would look unsubscribed |

---

## 2. Switching

The store name in the admin header becomes a menu: every store with its state (live, draft, offline), a
tick on the current one, and **Add a store**. With one store, only the last item is new.

**The danger is two tabs.** The design editor saves by itself. If the current store lived in the session,
switching in tab B would make tab A autosave store A's design into store B. So:

1. **The tab owns the choice.** It is kept in `sessionStorage` and sent as `X-Store-Id` by one helper,
   `adminFetch`. A store id is not a secret. Two tabs can work on two stores at once.
2. **The server checks it**, in the one query `session.ts` already runs: owned by this user and still open.
   Otherwise 409. It never falls back to another store.
3. **A tab with no choice yet** opens the last store used (`users.last_store_id`), then the oldest.
4. **A write that names no store is refused** when the account has more than one: the session comes back
   without a `storeId`. Most routes already answer that with an error. About nine never check, and would
   match no rows; phase 1 gives them the check. A forgotten call site fails instead of writing to the
   wrong shop.

Switching loads `/admin` afresh, as signing out does, so nothing from the last store survives in memory.

About 120 client call sites move to `adminFetch`. An ESLint rule bans plain `fetch` to those routes, so the
next one cannot be missed. The other API routes, about 70, do not change: they read `session.storeId`.

**Rejected:** the store in the URL (`/admin/[store]/…`). It is the nicer end state and gives shareable
links, but it moves every admin page and the API calls would still need the header. It can be added later.

---

## 3. Adding and closing a store

**Add a store** asks for a name and address, shows the price, and needs a second factor because it spends
money. It then opens the existing setup wizard at the ShipStation step.

- Setup runs are kept per store, so an unfinished second store never disturbs the first.
- Needs an active subscription. Without one, the button leads to Billing.
- At most 10 stores per account, a constant. It bounds the cost of a mistake or a free-year coupon.

**Close store** is the way to stop paying for one. It sets `stores.closed_at`, takes the storefront offline
and stops its syncs. Nothing is deleted, the address stays reserved, and it can be reopened. The last open
store cannot be closed; cancelling the subscription does that job.

---

## 4. Billing

One subscription, one line: **plan price × open stores**. "Usage" is the number of stores.

**Not orders or sales.** The site promises "not a per-order fee, not a growth tier that introduces one
later". Metering orders would break that in public.

- The quantity sent to Stripe is always the *count* of open stores, never plus or minus one. Running it
  twice is harmless, and the daily cron corrects any drift.
- Adding creates the store and updates Stripe in one transaction. If Stripe refuses, there is no store.
- Stripe prorates both ways: a merchant pays for the days each store was open, on the next invoice. The
  confirmation says so before they agree.
- `$1 for 3 months` takes $18.99 off the *invoice*, not each store. A second store during the offer is full
  price, so the offer cannot be multiplied: $1.00 + $19.99 = $20.99.
- **A percentage coupon covers every store.** A friend with a free year gets up to 10 free stores.
- Resubscribing charges for every open store, so the button states the total.

### Plans

| | Basic | Pro |
|---|---|---|
| Everything the platform does today, except ↓ | yes | yes |
| Features where **we** pay for the model: page builder, blog, store copy, HS codes, analytics summary | no | yes |
| Connecting Claude or ChatGPT | yes | yes |

- **The line is who pays for the model.** Connected assistants run on the merchant's own Claude or ChatGPT
  plan. They also could not be sold as Pro: OpenAI forbids tools from mentioning upgrades, so a refused
  tool could not say why.
- `src/lib/billing/plans.ts` maps plan to features, and `requireFeature(session, 'ai')` guards the five
  routes. The plan is read from the Stripe price, not from metadata written at checkout.
- **Current subscribers keep AI at $19.99 a store.** The pricing page promises existing accounts keep their
  price, so `rebelshops_standard` stays as a plan nobody new can buy.
- The intro coupon is a fixed $18.99 off. Pro needs its own, or its first months would not be $1.

**Do not sell Pro yet.** Most of its features sit on a page that nothing links to, beside four "Coming
Soon" cards. Build the gate, leave everyone on the current plan, and launch Pro when that page is worth
paying for. "One plan", "no tiers" and "$19.99 is the entire amount" then change in the same release:
pricing page, its FAQ, the home page FAQ and `docs/marketing-copy.md`.

---

## 5. Reusing an integration

Where a store has no connection, the ShipStation step, the ShipStation card and the Stripe card each show
**Use the connection from Basecamp Audio**, above the normal form. One button per connected store.

Both need a recent second factor. Adding a store just asked for one, so inside ten minutes nobody is asked
twice. The browser sends only the other store's id. The server checks that one person owns both stores, and
no key ever reaches the page.

### ShipStation: copy the key

The key is tested live, then stored on the new store through `saveConnection`, which also registers that
store's own webhooks.

A copy, not a link, because sync progress, webhooks and settings all belong to a store. The cost is that
replacing a key would leave the other store on the old one, so saving a new key offers **Also update
Fernwood Goods, which uses the same key**, ticked.

| On one shared ShipStation account | |
|---|---|
| Orders cannot be confused | Order numbers start with six characters of the store's random id. (Demo stores share a prefix, so tests need random ids) |
| The warehouse can tell the shops apart | New: the store's name goes in ShipStation's custom field 1 |
| Both stores import the whole catalogue | Each has its own copy, with its own prices and text |
| **Stock can be oversold** | Each store counts for itself, and learns of the other's sales only at its next sync. The button says so |

- [ ] Check on a live account when ShipStation's count drops: at the order, or at the label. If at the order,
      a sale can queue a stock sync for the sibling store and close most of the gap.

### Stripe: share the account

The new store gets its own `payment_accounts` row naming the same Stripe account. No new identity check.

- The unique constraint on `stripe_account_id` goes. A trigger replaces it: **stores sharing an account must
  have the same owner.** This constraint is what stops one merchant's sales paying another, so it is
  replaced, not dropped.
- `savePaymentAccountStatus` updates every store on the account, which is right, but returns whichever row
  came first. `connect/status` displays that, so it must re-read its own store.
- Disconnecting one store leaves the other connected. That already works.
- The store's name is added to the card statement, or shoppers would see only the first shop's.
- The button says: one payout covers both stores, and to use it when the same business owns both.

---

## 6. Assistants (MCP)

`docs/plans/mcp-server.md` was written for one store per user, and nothing is built, so it is amended with
this plan rather than migrated later.

- **A connection names its stores.** The consent page lists the merchant's stores as tick boxes, none
  ticked to begin with. With one store the page is as planned.
- **Tools take an optional `store`,** the store's address name, never an id. It can only pick from the
  stores ticked at consent. With one store it is not needed. With several, leaving it out returns the
  list and asks; nothing is guessed. Every answer names its store.
- **Never read `last_store_id` or `X-Store-Id` here.** Clicking a menu in the browser must not move where an
  assistant writes.
- **A new store is not added to existing connections.** The merchant ticks it under Connected apps.
- Assistants cannot add, close or switch stores, or reuse an integration. Those are billing and keys, which
  no tool touches.

The one-store alternative, reconnecting to change store, was rejected. All installs of one app share an
identity, so a merchant could reach only one store at a time, and "how did my shops do today?" is the first
thing they will ask.

---

## 7. Data

Migrations are expand-only. 048 and 049 are taken by open pull requests, so these start at 050.

| Change | For |
|---|---|
| `users.last_store_id` → `stores`, `ON DELETE SET NULL` | §2 |
| `stores.closed_at` | §3. `publicStoreSql`, sync, crons and the session all exclude closed stores |
| `onboarding_sessions`: unique per store, and per user only while there is no store | §3 |
| `subscriptions.quantity`, default 1 | §4 |
| `payment_accounts`: same-owner trigger replaces the unique constraint | §5 |

`subscriptions.store_id` stops being read. The operator console joins on the owner and shows plan and number
of stores.

---

## 8. Build order

| # | Phase | Done when |
|---|---|---|
| 1 | **Switching** | An account given a second store by hand can work on both, in two tabs, without a crossed write |
| 2 | **Add, pay, close** | A merchant adds a store, sees it on the next invoice, and closes it |
| 3 | **Reuse buttons** | A second store takes an order using the first store's ShipStation and Stripe |
| 4 | **Basic and Pro** | The gate ships unused. Selling Pro waits for §4 |

**Phase 1 comes before MCP phase 2**, which builds the consent page and connection table. Everything else in
the two plans can go in either order.

## 9. Testing

- **Isolation:** one owner, two stores. Loop over every `/api/admin` route as store A and assert nothing of
  B's comes back; someone else's store id is a 409.
- **Two tabs:** in Chromium, switch in one while the design editor autosaves in the other.
- **No store named:** a write from a two-store account is refused.
- **Billing:** a Stripe test clock through add, renew, close, reopen, lapse and resubscribe, inside and after
  the intro offer. **How Stripe prorates while a coupon is active is unproven** and decides what the
  confirmation may promise.
- **Reuse:** another merchant's store id is refused by the route, and by the trigger (`db:verify`).

---

## 10. Decisions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Is "usage" the number of stores? | **Yes.** Metering orders breaks a published promise |
| 2 | What do Basic and Pro cost, per store? | **Basic $19.99**, as now. **Pro $29.99**, still under the $39 Shopify plan the site compares against |
| 3 | When does a new store start costing money? | **When it is added.** One moment, stated before they agree. Billing from publishing is kinder but needs rules for unpublishing |
| 4 | Does a free-year coupon cover every store? | **Yes, up to the cap.** You hand these codes out yourself |

A merchant who never subscribes still gets one free live store, as today. This plan closes that for a second
store and leaves the first alone.

## 11. Not in this plan

Teammates and roles, moving a store to another owner, copying a design or products between stores, reports
across stores in the admin, one shared stock count, and custom domains.
