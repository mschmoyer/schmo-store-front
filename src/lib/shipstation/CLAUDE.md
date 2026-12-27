# ShipStation Integration

Scope: `src/lib/shipstation/**`, `src/app/api/shipstation/**`, `src/app/api/admin/sync/**`,
`src/app/api/admin/integrations/route.ts` and `shipstation/**` beside it, `src/app/api/cron/sync`,
`src/app/api/jobs/process`, `src/app/api/onboarding/shipstation`, `scripts/shipstation-probe.mjs`. The scheduling side —
`src/lib/services/storeRefresh.ts` (refresh-on-visit) and `src/lib/services/afterResponse.ts`
(post-response drains) — decides *when* this library runs; read [When sync runs](#when-sync-runs).

Read this before changing anything in that surface. Most of what looks like an obvious improvement
here was already tried and reverted — see `docs/audits/shipstation-audit.md` for the findings each
rule below closes, and `docs/decision-log.md` for what changed after.

## One integration, two ways to reach it

A store holds **one** credential: an API key, or the tokens from signing in to ShipStation. Never both,
because they may be for different accounts (`store_integrations_one_credential`).

| Connected by | Credential | Calls go to |
|---|---|---|
| Signing in (switched off, see below) | OAuth tokens, renewed as needed | ShipStation's MCP server, `mcp.shipstation.com/mcp` |
| API key | The key | The V2 REST API, `api.shipstation.com` |

**ShipStation registers only the public addresses it has approved**, and any loopback one. It refused
`rebelshops.com` on 2026-12-24 (`invalid_redirect_uri`), so signing in is behind the `shipstation_sign_in` switch
on `/platform/features`, off by default. Turning it on registers with ShipStation first and stays off if that is
refused. While it is off, show merchants no trace of it. Stores already signed in keep working.

**Everything above `client.ts` is the same for both.** Callers ask for a V2 path; for a signed-in store
`mcp.ts` answers it by calling the matching tool. Pass `integration.credential` along and never look inside
it. A new endpoint needs an entry in `mcp.ts` too, or signed-in stores get a 400.

| Direction | How | Endpoint |
|---|---|---|
| Catalogue, inventory, warehouses **in** | Paged sync | `GET /v2/products`, `/v2/inventory`, `/v2/inventory_warehouses`, `/v2/inventory_locations`, `/v2/warehouses` |
| Orders **out** | Queued job on a paid order | `POST /v2/shipments` |
| Tracking **back** | Webhook-triggered or paged sync, 30-day window | `GET /v2/labels`, `GET /v2/fulfillments` |

The push sets `external_shipment_id` to our `order_number`; labels carry it back. Fulfilments do not,
so they match on `orders.shipstation_shipment_id`. Anything else belongs to the merchant's other sales
channels and is skipped.

**The Custom Store XML feed has been removed.** It was a second, parallel integration with its own
credentials, its own wire format and its own auth, and it could not import a catalogue. Its wire
format is preserved for reference in `docs/shipstation-custom-store.md`, which now documents a
surface this codebase no longer exposes — do not build against it without reinstating the endpoint.

## What the live API really does

Observed against a real account on 2026-12-23. `docs/shipstation-api-openapi.yaml` is older than the API
and wrong or silent on most of this, so trust this list, and re-check with the live account rather than
the file.

- **`create_sales_order: true` works**: the shipment appears in the merchant's Orders tab.
- **Nothing is de-duplicated.** The same `external_shipment_id` posted twice is two orders.
- **A missing weight is accepted as zero**, with no error.
- **A shipment never has tracking, and never becomes `shipped`.** Statuses are `pending`, `processing`,
  `label_purchased`, `cancelled`. Tracking is on `/v2/labels`, or on `/v2/fulfillments` for an order
  marked shipped without a label. No parcel appears in both.
- **Unknown query parameters are ignored, not refused.** `/v2/labels` filters on `created_at_start`,
  `/v2/fulfillments` on `create_date_start`; `sort_by=modified_at` is a 500 on the latter.
- **`/v2/inventory*` pages by cursor and ignores `page`.** The rest page by number.
- **`/v2/inventory?sku=` takes one parameter per SKU, 50 at most.** A comma list is a 400.
- **Two products may share a SKU.** We keep the first and warn about the others.
- **`product_id` is an integer** and our columns are text, so convert it before comparing in code. From
  [ShipStation's reference](https://docs.shipstation.com/apis/openapi/products/listproducts), not observed
  here. It does not say whether inactive products are listed when `active` is left out.
- **Carrier codes can exceed 20 characters**, the width of `orders.carrier_code`.
- Marking shipped cannot be undone by cancelling. When testing live, cancel shipments; never buy labels.

### What the MCP server really does

Observed on 2026-12-24 through a connected account. **RebelShops itself has not yet signed in to the real
one**, so what is marked † is assumed. `scripts/mock-shipstation-mcp.mjs` copies this list.

- **List tools read every page and refuse or ignore `page`.** `links.next` still names page 2. We cut the pages.
- **Answers are summaries.** Price, weight and image are missing, and `omitted_fields` does not list them all.
  `reveal_tool_result` gives the full record. Syncing a summary would blank those columns.
- **There is no way to revoke a token.** Disconnecting deletes ours; the merchant removes RebelShops in ShipStation.
- † A refresh token works once. † The full record of a very large list comes back whole. If it does not, the sync
  fails and says so rather than importing part of it.
- † The shape of `list_webhooks`, and of an error passed on from the V2 API.

## Rules

These are not style preferences. Each one closes a defect that reached production.

1. **Never call `fetch` against ShipStation directly.** Every outbound call goes through
   `shipStationFetch` (`client.ts`). It is the only place with retry, jittered backoff,
   `Retry-After` handling and a 429 policy. A hand-rolled `fetch` reintroduces P1-1, where a 429
   aborted one loop and was read as "no more pages" by another in the same function.
   This holds for signed-in stores: the MCP client gets its `fetch` from there.
2. **Never read credentials from a row yourself.** `credentials.ts` is the only module that
   decrypts. No `Buffer.from(key, 'base64')`, anywhere, ever — that was P0-9.
3. **Never log the API key, a token, the webhook secret, or a fragment of any.** Not a prefix, not the
   last four characters. Mask with `maskApiKey` if a value must be shown to the merchant.
4. **Every query is store-scoped.** Every function in this directory takes a `storeId` and threads
   it into the `WHERE` clause. A webhook authenticated for store A must not be able to name an
   order in store B (P0-7). If you write a query here without a `store_id` predicate, it is a bug.
5. **Never loop a whole catalogue inside one request.** Work is one page per unit
   (`runSyncPage`), chained through `job_queue` or bounded by `PAGE_CAP` + a time budget
   (`manualSync.ts`). Serverless invocations die at `maxDuration`; a page is a cheap thing to lose,
   a run is not.
6. **Never fail a checkout on a ShipStation error.** The local order is authoritative and is
   written first; the push to ShipStation is a queued job, never an inline call. Regressing this
   loses paid sales — it already did once. `createPaidOrder` enqueues the push after its
   transaction commits; the route then drains the store's queue in `after()`, post-response.
7. **Never report success for work that wrote nothing.** No `catch { log(); continue; }` around a
   per-record write. `/api/admin/sync/all` used to return `success: true` unconditionally.
8. **Never claim a connection test passed without a live call.** The test is
   `GET /v2/warehouses` with the real credential (`connectionTest.ts`). Regex and length checks are not tests (P0-2).
9. **Give a reused query parameter one explicit type.** A parameter bound both to a column and to a
   bare literal gets its type deduced twice, and Postgres rejects the statement rather than picking:
   `inconsistent types deduced for parameter $1 - DETAIL: text versus character varying`. This took
   out `recordSyncStatus`, which is the first statement every manual and background sync runs, so
   *every* sync failed before fetching a page. Cast it (`$1::text`) in **every** position, not just
   the one that looks ambiguous.

## How the pieces fit

```
Merchant signs in
  └─ POST /api/shipstation/oauth/start      (step-up, then ShipStation's address)
     → ShipStation → GET /api/shipstation/oauth/callback
        └─ the attempt must be this user's, for a store they own, unused and unexpired
        └─ code → tokens → connectionTest → saveConnection.saveConnection, as below

Merchant pastes V2 API key
  └─ POST /api/onboarding/shipstation  (validates live, then saves)
     or POST /api/admin/integrations  (the settings card)
     or POST /api/admin/integrations/shipstation
        └─ saveConnection.saveConnection
              └─ credentials.saveCredentials  → store_integrations (AES-256-GCM)
              └─ webhookRegistration.registerStoreWebhook
                    → POST /v2/environment/webhooks  (URL + x-rebelshops-webhook-secret header)

Catalogue in ────────────────────────────────────────────────────────────────
  Storefront view → /store/[storeSlug]/layout.tsx → after(): storeRefresh.refreshStoreIfStale()
      → atomic per-store throttle (≤ once / 10 min); then, for that store only:
          drain its job_queue (bounded) · enqueueStoreSync() if last sync > 60 min ·
          today's inventory snapshot if missing
      → syncOrchestrator.enqueueStoreSync()
            one job_queue row per operation, seeded at lastPageCompleted + 1
      → jobQueueService.processJobs({ storeId }) → syncOrchestrator.processSyncPageJob()
          → sync.runSyncPage(operation, page) → shipStationFetch → one transaction
          → on success, enqueues the next page; on the last page, closes the run
  Vercel Cron (daily 08:20 UTC) → /api/jobs/process → processJobs() unscoped — safety net
  Operator POST /api/cron/sync → runFullSync() — every store; NOT scheduled any more
  Admin "Sync" button → POST /api/admin/sync/* → manualSync.runManualSync()
      → the same sync.runSyncPage writers, looped inside the request, bounded
      → this path does NOT use the queue, so it does not wait for any drain

Orders out ──────────────────────────────────────────────────────────────────
  Paid order written locally (billing/orders.createPaidOrder, from the Stripe webhook or a
  free checkout in /api/checkout/session)
      → orderPush.enqueueOrderPush() → job_queue   (after the transaction commits)
      → route: after() → storeRefresh.drainStoreQueue(storeId)
      → orderPush.processOrderPushJob() → look up, then POST /v2/shipments (create_sales_order: true)
      → orders.fulfillment_sync_status: pending → queued → pushed | failed, or on_hold
  Not there? → flagged in /admin/orders (NOT_IN_SHIPSTATION_SQL) → POST /api/admin/orders/[id]/push

Tracking in ─────────────────────────────────────────────────────────────────
  Label bought or order marked shipped → POST /api/shipstation/webhook/<store-token>
      → webhookSecurity.authenticateWebhook() (token → store, secret header, optional HMAC)
      → body ignored → enqueueStoreSync(storeId, ['shipments']) → after(): drainStoreQueue(storeId)
  Also: the full sync, the orders list's Refresh button, and a daily check
  (syncOrchestrator.enqueueAwaitingTracking) of stores with orders still out
```

### When sync runs

Production Postgres is Neon, which scales to zero after ~5 idle minutes. Until 2026-10-21 an hourly
`/api/cron/sync` and a `*/5` `/api/jobs/process` kept it awake around the clock, mostly for stores
nobody was looking at. Now work is driven by events:

- **A storefront view** refreshes that store, after the response, at most once per
  `STORE_REFRESH_INTERVAL_MINUTES`. A store nobody visits is not synced — by design.
- **A request that enqueues store-scoped work** drains that store's queue after responding, via
  `scheduleStoreDrain` in `src/lib/services/afterResponse.ts`. **If you add a route that enqueues
  a job, add the drain**, or the job waits for the next visit or the daily cron.
- **One daily cron** drains the queue unscoped, for NULL-`store_id` jobs, elapsed retries and
  unvisited stores.

The first visitor after a quiet spell sees pre-refresh data; the refresh they trigger is for the next
one.

## Module map

| File | Owns | Do not |
|---|---|---|
| `client.ts` | The only HTTP entry point. Retry, backoff, `Retry-After`, discriminated `ShipStationResult`. | Add a second fetch wrapper. Throw instead of returning a failure. |
| `credential.ts` | The type every caller passes around, and what a lapsed sign-in is called. | Branch on it outside `client.ts` and `connectionTest.ts`. |
| `mcp.ts` | V2 requests as MCP tool calls, for signed-in stores. | Treat a list it cannot find as empty: that decides whether an order is created. |
| `oauth.ts` | Signing in: registration, PKCE, code and refresh exchange. | Store tokens here. Read a failed request as "signed out". |
| `connectionTest.ts` | The live connection test. | Pass a test without a call. |
| `credentials.ts` | Read/write of `store_integrations`, and renewing tokens under a row lock. Masking, webhook URL building, sync status. | Decrypt anywhere else. Query without a `storeId`. |
| `saveConnection.ts` | The one way a route saves a key or its settings: store, log, register webhooks. Gives up on ShipStation in seconds, because someone is waiting. | Call `saveCredentials` from a route. Fail a save because registration failed. |
| `crypto.ts` | AES-256-GCM at rest, `ssenc:v1:` / legacy `b64v0:` formats, self-healing upgrade. | Add a third format. Make a missing key non-fatal. |
| `sync.ts` | One page of one operation, written in one transaction. `SYNC_OPERATIONS` dependency order. | Loop pages here. Reorder operations (`products` must precede `inventory`). |
| `syncOrchestrator.ts` | Turning "sync this store" into chained `job_queue` rows; `sync_runs` cursor. | Build a second queue. `jobQueueService` already is one. |
| `manualSync.ts` | Operator-triggered sync that finishes in its own request. `PAGE_CAP`, `DEFAULT_BUDGET_MS`. | Remove the bounds. Fork the writers — it must call `runSyncPage`. |
| `orderPush.ts` | Queued order push to `POST /v2/shipments`, enqueued by `billing/orders.ts::createPaidOrder` after the transaction commits. Sets `external_shipment_id` to the order number. | Push inline from a checkout path. Fail a paid checkout on a ShipStation error. |
| `webhookSecurity.ts` | Inbound auth: path token → store, shared-secret header, optional body HMAC. | Trust anything in the payload to identify the tenant. |
| `webhookRegistration.ts` | `POST`/`DELETE /v2/environment/webhooks`. Idempotent by URL and event. Runs on every save that leaves the integration on, with or without a new key. | Register without the secret header. |
| `webhookPayload.ts` | V1 `ITEM_*_NOTIFY` parsing, for old queued jobs only. V2 never sends these. | Use it for V2 deliveries. |
| `skuConflicts.ts` | Wording for catalogue mismatches, judged once the list has been read. | Word a warning where a single record is handled; it cannot tell a duplicate from an old link. |
| `skuWarnings.ts` | Keeping that judgement on the store, and collecting the list a queued run reads page by page. | Store a judgement of a list that was not read to its end. |
| `weight.ts` | Weight units, ours and theirs. | Convert weights anywhere else. |
| `utils.ts` | Date, status-map, money and validation helpers. | Put network or DB code here. |

## Outbound API surface (ShipStation V2)

The tool for each path is in `mcp.ts`.

Base: `shipStationBaseUrl()` — `https://api.shipstation.com`, or `npm run dev:mock`'s in-memory stand-in
under `next dev`. Never hard-code the host. Auth header: `api-key: <key>` (lowercase, per the OpenAPI contract).
The contract lives at `docs/shipstation-api-openapi.yaml`.

| Method | Path | Called from | Notes |
|---|---|---|---|
| GET | `/v2/warehouses` | `sync.syncWarehousesPage`, both connection-test routes, onboarding validation, probe | Unpaged — returns everything in one call. Also the canonical liveness probe. |
| GET | `/v2/products?page&page_size` | `sync.syncProductsPage`, probe | Some accounts expose it, some 404. A 404 surfaces `PRODUCTS_ENDPOINT_UNAVAILABLE` and the rest of the sync continues (P0-5). Read `price.amount` for cost, not `customs_value.amount`. |
| GET | `/v2/inventory?limit \| cursor` | `sync.syncInventoryPage`, probe | Stock levels by SKU. |
| GET | `/v2/inventory_warehouses?limit \| cursor` | `sync.syncInventoryWarehousesPage`, probe | |
| GET | `/v2/inventory_locations?limit \| cursor` | `sync.syncInventoryLocationsPage`, probe | |
| GET | `/v2/shipments?external_shipment_id` | `orderPush.findExistingShipment` | Before every create. |
| GET | `/v2/labels`, `/v2/fulfillments` | `sync.syncShipmentsPage`, probe | Tracking. |
| POST | `/v2/shipments` | `orderPush.pushOrderToShipStation` | `create_sales_order: true`. Money fields are **decimal dollars**, not cents — no `/100`. Not covered by the probe (it would create real records). |
| GET | `/v2/environment/webhooks` | `webhookRegistration`, probe | Used to make registration idempotent. |
| POST | `/v2/environment/webhooks` | `webhookRegistration.registerStoreWebhook` | Carries `headers: [{ x-rebelshops-webhook-secret }]`. Not probed. |
| DELETE | `/v2/environment/webhooks/{id}` | `webhookRegistration.unregisterStoreWebhook` | Not probed. |

`PAGE_SIZE` is 100. Run `SHIPSTATION_API_KEY=<key> npm run shipstation:probe` to verify every
read endpoint is both reachable **and shaped the way the parsing code expects** — a 200 whose
collection sits under a different key syncs zero rows without raising, which mocked unit tests
cannot catch.

## Inbound API surface (ours)

| Method | Route | Auth | Purpose |
|---|---|---|---|
| POST | `/api/shipstation/webhook/[storeToken]` | Path token + `x-rebelshops-webhook-secret`, optional `x-shipstation-signature` HMAC | The live webhook receiver. 401 before the body is parsed. Body capped at 512 KB. |
| POST/GET | `/api/shipstation/webhook` | none | **Retired.** Returns 410 with an explanation. Do not revive; it could not identify a tenant (P0-7). |
| GET/POST | `/api/admin/integrations` | merchant session | What the settings card uses. A blank `apiKey` keeps the stored one. `webhookRegistration` in the answer says whether tracking events were subscribed. |
| GET/POST/DELETE | `/api/admin/integrations/shipstation` | merchant session | Read masked config / save key + register webhook / disconnect. Returns only what the server will honour — never a credential it invented (P0-1). |
| POST | `/api/admin/integrations/shipstation/test` | merchant session | Live `GET /v2/warehouses` against the submitted key, else the stored one. Routed through `shipStationFetch`. |
| POST | `/api/admin/integrations/test` | merchant session | Generic tester (`{ integrationType: 'shipstation' \| 'stripe' }`). Also hits `/v2/warehouses`, but with a raw `fetch` — see Known gaps. |
| POST | `/api/shipstation/oauth/start` | merchant or onboarding session, step-up | Returns ShipStation's sign-in address. Refuses any host but the canonical one, whose cookie the callback needs. |
| GET | `/api/shipstation/oauth/callback` | merchant session + single-use `state` | Finishes the sign-in. Saves nothing until a live call works. Redirects with `?shipstation=<outcome>`. |
| POST | `/api/onboarding/shipstation` | onboarding session | `{ apiKey }` validates live then saves; `{ skip: true }` records an honest skip. |
| POST | `/api/admin/sync/all` | merchant session | All five operations in dependency order, synchronously. |
| POST | `/api/admin/sync/{products,inventory,warehouses,inventory-warehouses,inventory-locations,shipments}` | merchant session | One operation. All six are `createSyncRoute(...)` — a name and an operation, nothing else. `shipments` is the only one that writes to `orders`; the admin orders list's Refresh button posts it. |
| POST | `/api/admin/orders/[id]/push` | merchant session | Send one paid order now; returns ShipStation's own reason on failure. |
| GET/POST | `/api/admin/sync/status` | merchant session | `sync_logs` history and aggregate statistics. |
| GET/POST | `/api/cron/sync` | `Authorization: Bearer $CRON_SECRET` (or `SYNC_AUTH_TOKEN`) | **Schedules**, does not execute. Enqueues one job per store per operation. **No longer on a cron** — operator trigger only; per-store sync now comes from storefront visits. |
| GET/POST | `/api/jobs/process` | `Authorization: Bearer $CRON_SECRET` | Drains `job_queue`, unscoped. 25 jobs/batch, 50 s work budget. **Daily** safety-net cron (08:20 UTC); store-scoped drains happen in `after()` on the requests that enqueue. |
| — | `/store/[storeSlug]` (layout) | none (public storefront) | Not an API route, but it is the main sync trigger: `after()` → `refreshStoreIfStale(store.id)`. |
| GET/POST | `/api/admin/integrations/monitoring` | merchant session | Health, metrics, queue stats, retry hatch. |

## Credentials

One per store, in `store_integrations`: `api_key_encrypted`, or `oauth_access_token_encrypted` with its refresh
token. Saving either clears the other. **"Is it connected?" is `has_credentials`**, a generated column; do not
test `api_key_encrypted`.

**Renewing.** Once, under `SELECT … FOR UPDATE`, because a refresh token may work only once and two callers using
it would sign the store out. When ShipStation says the sign-in is over, `oauth_rejected_at` is set, nothing more is
sent, and the card asks the merchant to reconnect. The store still counts as connected, so that its failed syncs
and unsent orders are reported. Failing to *reach* ShipStation is not a sign-out.

The rule P0-1 established still holds: **never show a merchant a credential the
server will not accept.** The old screen generated a pair client-side with `Math.random()` that the
server never stored. Whatever the UI displays must be exactly what was persisted.

All of them are AES-256-GCM under `SHIPSTATION_ENCRYPTION_KEY`:

```
ssenc:v1:<iv-b64>.<tag-b64>.<ciphertext-b64>   current
b64v0:<base64>                                 legacy, tagged by migration 022
```

`SHIPSTATION_ENCRYPTION_KEY` must decode to exactly 32 bytes — hex (64 chars), base64, or 32 raw
characters; generate one with `openssl rand -base64 32`. **It fails closed**: without it every
credential read throws `ShipStationKeyError`, including the legacy branch that would otherwise have
worked. This is deliberate. If ShipStation is silently doing nothing in an environment, check this
variable first — that exact omission took down production sync once already.

Legacy rows self-heal: `upgradeCiphertext` re-encrypts on first read with a key present, so no
backfill job is needed.

**Attaching a real key locally.** No path reads a merchant key from the environment, so
`SHIPSTATION_API_KEY` in `.env.local` connects nothing — a `store_integrations` row has to exist.
`npm run shipstation:connect` is the headless equivalent of onboarding step 3: it validates the key
against `GET /v2/warehouses` first and only writes an encrypted row if that call succeeded, exactly
as rule 8 requires. `--no-verify` stores it unproven, for an environment whose egress policy blocks
api.shipstation.com. See `docs/claude-session-setup.md`.

## Webhooks

ShipStation deliveries carry no field identifying our tenant, so tenancy is in the URL. Three
checks, in `webhookSecurity.authenticateWebhook`:

1. **Path token** — `/api/shipstation/webhook/<token>`, 192 bits of randomness, resolves the store.
2. **Shared secret header** — `x-rebelshops-webhook-secret`, registered with the subscription via
   the contract's `create_webhook_request_body.headers`, compared in constant time.
3. **Body HMAC when present** — `x-shipstation-signature`, HMAC-SHA256 of the raw body.

Every failure is a generic 401. Never tell an unauthenticated caller which check failed or whether
a token maps to a real store.

**The body is a doorbell.** We subscribe to `label_created_v2` and `fulfillment_shipped_v2`, whose
payloads are undocumented, so nothing is read from them: any authenticated delivery queues a tracking
sync. The previous handler accepted only V1's vocabulary and refused every V2 delivery with a 400.
Delivery itself can only be tested from a public https origin.

## Sync

`shipments` runs last and depends on nothing. It re-reads a fixed 30-day window; a parcel already
recorded changes nothing. `sync_runs` for it are excluded from `readSyncEligibility`, or webhooks would
keep postponing the catalogue sync.

`SYNC_OPERATIONS` runs in dependency order and the order matters — `products` before `inventory`, so
stock levels land on rows that exist:

```
warehouses → inventory-warehouses → inventory-locations → products → inventory → shipments
```

`warehouses` is the only unpaged operation. Progress lives in `sync_runs.last_page_completed`, so a
run that dies at page 37 resumes at 38.

A page that fails closes its run, but its job stays queued to retry, holding the page's `dedupe_key`.
`enqueueStoreSync` first retires such jobs. Without that, a sync started within seconds of a failure opened a
run that no job served.

Two callers, one set of writers:

- **Queued** — `refreshStoreIfStale` (or an operator's `/api/cron/sync`) enqueues; the store's
  `after()` drain, or the daily `/api/jobs/process`, runs one page per job.
- **Manual** — `/api/admin/sync/*` loops the same `runSyncPage` inline, capped at `PAGE_CAP` (50)
  pages per operation and `DEFAULT_BUDGET_MS` (240 s, inside the 300 s `maxDuration` from
  `vercel.json`). Exceeding either sets `truncated` in the response rather than dying mid-write.

If you add an operation, add it to `SyncOperation`, `SYNC_OPERATIONS`, `PAGED_OPERATIONS` if it
pages, a writer in `sync.ts`, the `runSyncPage` switch, and `scripts/shipstation-probe.mjs`.

A stock correction is skipped for a variant whose count changed while ShipStation was being asked: its answer is
older than the sale. The next sync compares again.

## Order push

Nothing here buys a label. The parcel weight is the sum of the products' weights; when any is unknown
the order is still sent, at zero, with a warning on the order naming the SKUs.

Each line goes out as it was sold: the SKU, options and weight come from the snapshot on
`order_items`, never from the product as it is now.

A paid order is held back in one case: `orders.fulfillment_hold_reason` is set, because it came up
short or its variant was deleted or given another SKU. Both `enqueueOrderPush` and
`pushOrderToShipStation` check it. A merchant sends it with `POST /api/admin/orders/[id]/release`.

`orders.fulfillment_sync_status` moves `pending → queued → pushed | failed` (plus
`not_applicable`, and `on_hold`, which is not a failure and is never retried automatically). Idempotent by construction: a non-null `orders.shipstation_shipment_id` short-
circuits the push, an advisory lock held until the outcome is recorded stops two running at once, and each attempt looks the order up
before creating it. The create is never retried blind. A body-level rejection is not retryable — the
payload is wrong and retrying will not fix it.

## Variants

Stock and catalogue records are matched by SKU to a **variant**, never to a product with options.
SKUs are unique per store, by constraint. A catalogue record for a variant of a multi-variant product
only links it and fills in a missing weight; the merchant's price and name stay.

Letter case never tells two SKUs apart: compare with `lower()` in SQL and `sameSku()` in code. Stock and
orders go by SKU, not by ShipStation's id, so a record that disagrees with us (a SKU changed on one side,
a second record with the same SKU, an id and SKU naming different variants) is left alone and returned in
`warnings`, one per item, which the Sync buttons show.

**The inventory sync sets aside units ShipStation cannot know about**: those on paid, open orders it has not
been sent, added by hand or not (`UNSENT_ORDER_SQL` in `sync.ts`). They stay in `on_hand`, as on its shelf, and
are added to `committed`. Never take them off `on_hand` as well. So cancelling an order after a sync frees
`committed` rather than adding stock (`returnStock` in `billing/manual-orders/cancel.ts`). Once a pickup is
marked done, only the merchant can lower ShipStation's count, and the dialog says so. A page locks all its
products first, in checkout's order; one by one, a sync and an order could deadlock.

**What a sync found wrong is kept in `store_integrations.sku_warnings`**, and only a product list read to its
end replaces it: half a list makes sound links look broken. A queued run collects `[id, sku]` pairs in
`sync_runs.catalogue` until its last page, up to `CATALOGUE_CAP`; past that it judges nothing. `finishRun`
empties the column, so close a run through it and nowhere else.

**An old link is normal.** Giving a synced product options keeps its ShipStation id on one variant, which
then usually has a new SKU. Do not clear or move that link in a sync or a save: the record it frees would be
imported as a new product. `docs/shipstation-links.md` is the repair, `npm run shipstation:relink` the tool.

## Data model

| Table | Role |
|---|---|
| `store_integrations` | Per-store credentials, webhook token/secret/id, sync status, `configuration` JSONB. |
| `shipstation_oauth_clients` | Our registration with ShipStation, one per redirect address. Replaced when it says it does not know us, or when a merchant tries again after a sign-in that never came back. |
| `shipstation_oauth_attempts` | Sign-ins under way: hashed `state`, PKCE verifier, who and which store. Used once. |
| `sync_runs` | Per-run cursor (migration 022): `last_page_completed`, counts, status, and the product list so far (`catalogue`, 054). |
| `sync_logs` | Per-run outcome, store-scoped. Backs `/api/admin/sync/status`. |
| `job_queue` | Work. `shipstation_sync_page`, `shipstation_order_push`, plus notification types. Has `store_id` and a `dedupe_key` with a partial unique index. |
| `shipstation_warehouses`, `shipstation_inventory_warehouses`, `shipstation_inventory_locations` | Mirrors of the upstream collections. |
| `products`, `inventory` | Catalogue and stock, written by the sync writers. |
| `orders` | `fulfillment_sync_status`, `fulfillment_sync_error`, `fulfillment_sync_attempts`, `fulfillment_pushed_at`, `shipstation_shipment_id`. |
| `shipfroms` | Origin addresses (renamed from warehouses in migration 014). |

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `SHIPSTATION_ENCRYPTION_KEY` | **Yes, wherever credentials are read** | 32-byte AES-256-GCM key. Fails closed. |
| `CRON_SECRET` | Yes in deployed environments | Bearer for `/api/cron/*` and `/api/jobs/process`. |
| `SYNC_AUTH_TOKEN` | Optional | Legacy operator bearer, still accepted by `/api/cron/*`. |
| `SHIPSTATION_API_KEY` | Optional | Fallback for `/api/products/[productId]` and the probe script. Per-store keys come from the database. |
| `SHIPSTATION_WAREHOUSE_ID` | Optional | Default ship-from when an order names none. |
| `NEXT_PUBLIC_APP_URL` | Yes for webhooks | Origin used to build the per-store webhook URL. |

Per-store ShipStation keys are **never** environment variables — the platform is multi-tenant.

## Testing

- `src/lib/shipstation/__tests__/fulfilment.test.ts` — orders out, tracking back, webhooks and product
  sync, against real Postgres and a fake that copies the live behaviour above.
- `src/lib/shipstation/__tests__/signIn.test.ts` — signing in, renewal, and all of the above for a signed-in
  store, through the real MCP client. `tests/e2e/shipstation-sign-in.spec.js` is the round trip in a browser.
- `src/lib/shipstation/__tests__/skuLinks.db.test.ts` — repeated catalogue syncs, old links and their repair,
  with integer ids. `skuConflicts.test.ts` covers the wording alone.
- `src/lib/shipstation/__tests__/queuedSync.db.test.ts` — restarting after a failure, and SKU warnings kept
  across pages.
- `tests/e2e/shipstation-fulfilment.spec.js` — the same trip through the screens.
- `src/lib/shipstation/__tests__/manualSync.test.ts` — the bounded manual path.
- `src/app/api/onboarding/_lib/__tests__/shipstation.test.ts` — live-validation behaviour.
- The network boundary is injectable everywhere (`fetchImpl`, `sleepImpl`, `randomImpl`,
  `maxAttempts`, `baseDelayMs`, `timeoutMs`). **Use it.** Test retry and backoff for real rather
  than mocking the module away — that is the whole reason the seam exists.
- `npm run shipstation:probe` is the only check that catches a response whose *shape* changed.
- `src/lib/shipstation/__tests__/scriptCiphertext.test.ts` — pins `scripts/connect-shipstation.js`
  to this module's ciphertext format. The script cannot import `crypto.ts` (CommonJS vs. app
  TypeScript), so it carries a copy; the test decrypts a script-written value through
  `decryptSecret` so the copies cannot drift.

## Known gaps

Live at the time of writing. Confirm against `docs/decision-log.md` before acting.

- **A parcel sent more than 3 days after the order first shipped is not emailed.** `shipped_at` is the
  first dispatch, and `src/lib/email/order-emails.ts` skips stale ones so a first sync cannot announce
  old orders.
- **Cancelling or refunding here does not cancel in ShipStation.**
- **A multi-parcel order shows only its newest tracking number.**
- **Replacing a key with another account's leaves the old account's webhooks in place.** They only trigger
  an extra tracking sync, against the new account. Disconnecting first removes them.

- **The queue drains only when something happens.** Since 2026-10-21 there is no frequent drain:
  sync pages chain through visits, the enqueuing request's `after()` drain, and one daily cron. A
  long catalogue sync on a store with one visit a day can take days to finish. Acceptable while
  traffic is near zero; revisit with real traffic.
- **Signing in has only been proven against our stand-in**, never the real server. See the † list above.
- **Nobody is emailed when a sign-in ends.** The Integrations card says so, and orders show as not sent.
- **`src/app/api/admin/integrations/test/route.ts` calls `fetch` directly** (`:85`) instead of
  `shipStationFetch`, so it has no retry or rate-limit handling. It does make a real call, so it
  is honest — just not hardened. Prefer `/api/admin/integrations/shipstation/test`.
