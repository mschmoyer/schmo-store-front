# Plan: one account, many stores

**Status:** proposed 2026-12-24. Nothing is built. **Extra stores are free for now.** The prices in §4 are a
sketch for later, and no billing changes are scheduled.

**Goal:** a merchant runs several stores from one sign-in, switches between them in one click, and can
reuse a ShipStation or Stripe connection they already have. Later, one plan decides their features and each
extra store has a price.

---

## 1. The shape of it

| Piece | Decision |
|---|---|
| Account | The user. No organizations or teammates yet |
| Current store | Chosen per browser tab, checked against ownership on every request |
| Bill | Nothing extra for now. Later, one Stripe subscription per account (§4) |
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
| `billing/checkout` | One line, the $19.99 plan, always |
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
2. **The server checks it**, in the one query `session.ts` already runs: owned by this user, otherwise
   409. It never falls back to another store.
3. **A tab with no choice yet** opens the last store used (`users.last_store_id`), then the oldest.
4. **A write that names no store is refused** when the account has more than one: the session comes back
   without a `storeId`. Most routes already answer that with an error. About nine never check, and would
   match no rows; phase 1 gives them the check. A forgotten call site fails instead of writing to the
   wrong shop.

Switching loads `/admin` afresh, as signing out does, so nothing from the last store survives in memory.

About 120 client call sites move to `adminFetch`. An ESLint rule bans plain `fetch` to those routes, so the
next one cannot be missed. The other API routes, about 70, do not change: they read `session.storeId`.
`/api/shipstation/oauth/start` counts too. Its callback cannot carry a header, but the sign-in attempt
already names the store.

**Rejected:** the store in the URL (`/admin/[store]/…`). It is the nicer end state and gives shareable
links, but it moves every admin page and the API calls would still need the header. It can be added later.

---

## 3. Adding a store

**Add a store** asks for a name and address, then opens the existing setup wizard at the ShipStation step. It
is free, and needs no subscription.

- Setup runs are kept per store, so an unfinished second store never disturbs the first.
- The ShipStation sign-in callback looks up the setup run by user. It must use the store named in the
  attempt, or a second store would connect without its setup step being ticked.
- At most 10 stores per account, a constant. While stores are free, this is the only limit on abuse.
- To take a store down, unpublish it, as today. **Closing** a store comes with billing: it is how a merchant
  will stop paying for one. It keeps the data and the address, and can be undone.

---

## 4. Billing: a sketch for later

Nothing here is scheduled, and today's subscription keeps working as it does now. An account that stops
paying one still has all its stores taken offline after the grace period.

**When charging starts, nobody is billed for a store they added for free** until they have been told the
price and agreed to it.

| | First 3 months | After that |
|---|---|---|
| **Basic**, first store included | $1 in total | $9.99 a month |
| **Pro**, first store included | $1 in total | $39.99 a month |
| Each store after the first, either plan | $20 a month | $20 a month |

So three stores cost $49.99 a month on Basic and $79.99 on Pro.

**Orders are not metered.** The site promises "not a per-order fee, not a growth tier that introduces one
later". Usage is the number of stores.

### In Stripe

One subscription with two lines: the plan (quantity 1) and **Additional store** (open stores minus one,
absent at zero).

- **The offer is a one-time $1 line plus 100% off the plan for three months.** The coupon applies to the
  plan products only, so one coupon serves both plans and never discounts an extra store. It stays limited to
  an account's first subscription, or cancelling every three months would buy $1 pricing for good.
- The number of stores is always set from a *count*, never plus or minus one. Running it twice is harmless,
  and the daily cron corrects any drift.
- Adding creates the store and updates Stripe in one transaction. If Stripe refuses, there is no store.
- Stripe prorates both ways: a merchant pays for the days each extra store was open, on the next invoice. The
  confirmation says so before they agree.
- Lines are found by their price, never by position. `subscriptions.ts` reads the first line today.
- The next charge comes from Stripe's invoice preview, not our own arithmetic, which knows one line only.
- **Signup coupons cover the plan, not extra stores.** That restriction can only be set when a Stripe coupon
  is created, so codes already used at checkout would still discount everything. A merchant on a no-card
  coupon must add a card before adding a store.
- Resubscribing charges for every open store, so the button states the total.

### Today's offer charges $3, not $1

**A live fault, older than this plan.** The pricing page says "Your first three months cost $1 total" and the
Terms say the same. Checkout attaches $18.99 off each of three invoices, so the card is charged $1 three
times. The new offer fixes it for good. Until then:

- [ ] Charge new subscribers $1 in total, or correct the pricing page and Terms, whenever suits
- [ ] Look in Stripe for anyone charged a second or third dollar, and credit them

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
- **Current subscribers keep $19.99 with AI.** The pricing page promises existing accounts keep their price,
  so `rebelshops_standard` stays as a plan nobody new can buy. They may move to Basic, and lose AI, if they
  choose. Their extra stores cost $20 like anyone's.
- Pro's AI needs a monthly cap per account. Three months for $1 would otherwise buy unlimited use of a model
  we pay for; the only limit now is per minute.

**Before Pro is sold**, its tools need a way in. They sit on a page nothing links to, beside four "Coming
Soon" cards. Those cards go, and the tools join the navigation.

**The site changes in the same release:** "One plan", "no tiers", "$19.99 is the entire amount", the
comparison table, the Terms and `docs/marketing-copy.md`. Two things for the copy:

- Call it "$1 for three months", not a free trial. It takes a card and a dollar.
- Basic at $9.99 makes the comparison with Shopify's $39 plan stronger. Pro costs slightly more than it.

---

## 5. Reusing an integration

Where a store has no connection, the ShipStation step, the ShipStation card and the Stripe card each show
**Use the connection from Basecamp Audio**, above the normal form. One button per connected store.

Both need a recent second factor, asked for once if both are used within ten minutes. The browser sends
only the other store's id. The server checks that one person owns both stores, and no key or token ever
reaches the page.

### ShipStation: sign in again, or copy the key

| The other store connected by | The button |
|---|---|
| Signing in, the main way since 3.25.0 | Starts a sign-in for this store, and says to choose the account Basecamp Audio uses. One approval, if they are still signed in to ShipStation |
| API key | Copies the key: tested live, then stored through `saveConnection` |

Either way the new store registers its own webhooks.

**A sign-in is never copied.** Its refresh token may work only once, so two stores holding copies would sign
each other out.

- [ ] Check on a live account that a second sign-in leaves the first one working. If it does not, both stores
      must share one set of tokens, kept in a row of its own instead of on `store_integrations`.

A key is copied, not linked, because sync progress, webhooks and settings all belong to a store. The cost is
that replacing a key would leave the other store on the old one, so saving a new key offers **Also update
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

Migrations are expand-only. 048 and 050 are on `main` and 049 is in an open pull request, so these start at 051.

| Change | For |
|---|---|
| `users.last_store_id` → `stores`, `ON DELETE SET NULL` | §2 |
| `onboarding_sessions`: unique per store, and per user only while there is no store | §3 |
| `payment_accounts`: same-owner trigger replaces the unique constraint | §5 |

With billing, later: `subscriptions.extra_stores`, and `stores.closed_at`, which `publicStoreSql`, syncs,
crons, the session and MCP must all check.

`subscriptions.store_id` stops being read. The operator console joins on the owner and shows plan and number
of stores.

---

## 8. Build order

| # | Phase | Done when |
|---|---|---|
| 1 | **Switch and add** | A merchant adds a second store, sets it up, and works on both in two tabs without a crossed write |
| 2 | **Reuse buttons** | A second store takes an order using the first store's ShipStation and Stripe |
| Later | **New prices, Basic and Pro** | A new merchant pays $1 once, then $9.99 or $39.99. A current one notices nothing |
| Later | **Pay for extra stores, and close them** | A merchant agrees to $20 a month, sees it on the next invoice, and can close the store |

**Phase 2 waits for one real ShipStation sign-in.** The sign-in on `main` has only run against a stand-in.

**Phase 1 comes before MCP phase 2**, which builds the consent page and connection table. Everything else in
the two plans can go in either order.

## 9. Testing

- **Isolation:** one owner, two stores. Loop over every `/api/admin` route as store A and assert nothing of
  B's comes back; someone else's store id is a 409.
- **Two tabs:** in Chromium, switch in one while the design editor autosaves in the other.
- **No store named:** a write from a two-store account is refused.
- **Billing, later:** a Stripe test clock through subscribe, add, renew, close, reopen, change plan, lapse and
  resubscribe, inside and after the offer. The first four invoices for one store must be $1, $0, $0 and the
  plan price. **How Stripe prorates while a coupon is active is unproven** and decides what the confirmation
  may promise.
- **Reuse:** another merchant's store id is refused by the route, and by the trigger (`db:verify`).

---

## 10. Decisions

Settled by the owner on 2026-12-24: extra stores are free for now, and the prices in §4 are a sketch.

To settle before charging:

| # | Question | Recommendation |
|---|---|---|
| 1 | May a merchant stay live without ever subscribing? They can today | **No, once prices are real.** Publishing would need the $1 plan. Stores already live get notice first |
| 2 | When does an extra store start costing money? | **When it is added.** One moment, stated before they agree |
| 3 | Do signup coupons cover extra stores? | **No.** They cover the plan |

## 11. Not in this plan

Teammates and roles, moving a store to another owner, copying a design or products between stores, reports
across stores in the admin, one shared stock count, and custom domains.
