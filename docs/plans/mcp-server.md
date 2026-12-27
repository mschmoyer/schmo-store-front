# Plan: run your store from Claude or ChatGPT

**Status:** built 2026-12-25, behind two switches that start off (`docs/mcp.md`). Proven with the real Claude
Code and Codex. Still to be tried with hosted Claude and ChatGPT, on the live site with operators only.

**Goal:** a merchant connects RebelShops to Claude or ChatGPT in about a minute, then asks for new
orders, sales, a sync, a new product or a manual order. The connection uses real sign-in, shows the
merchant what they are granting, and can be cut off instantly.

External facts were read from the vendors' docs on 2026-12-24 and are linked in §12. Items marked
**(unproven)** come from docs alone.

---

## 1. The shape of it

| Piece | Decision |
|---|---|
| Server | One remote MCP server at `https://rebelshops.com/mcp`, inside this Next.js app |
| Sign-in | OAuth 2.1. RebelShops is the authorization server, using the Better Auth install we already have |
| Tools | 13 narrow tools over the same services the admin uses. No catch-all tool |
| Clients | Claude (web, desktop, mobile, Claude Code), ChatGPT and Codex, from one server |
| Bundle | One plugin with shared skills, packaged for both products |
| Docs | `/docs` on the marketing site, with one-click copy for each client |

**The URL is permanent.** Claude requires the metadata's `resource` to equal the URL the user typed,
and OpenAI makes a changed URL a re-publish and a reconnect for every user. `www.` answers with a
redirect that drops the token, so only the bare domain is ever printed.

**Not a subdomain.** `next.config.ts` redirects every other host to the apex, and one origin keeps the
session cookie, consent page and issuer together. `/mcp` can be rewritten to another project later
without changing the URL.

---

## 2. Authentication

### What was rejected

| Option | Why not |
|---|---|
| API keys pasted into a client | ChatGPT does not accept them. They never expire, carry no scope, and end up in dotfiles and chat logs |
| Passing Google's token through | The MCP spec forbids it. The token was issued to a different audience and says nothing about a store |
| Accepting the session cookie's token as a bearer | `session.ts` refuses bearer tokens on purpose. A session can do everything the merchant can |
| A hosted identity provider | A second user directory beside the one we own. Clerk was tried and dropped |
| Writing our own OAuth server | The most security-sensitive code in the project, for no gain |

**Chosen: `@better-auth/mcp` with `@better-auth/cimd`**, on the existing Better Auth instance. It
covers PKCE, audience-bound tokens, refresh rotation with replay detection, client metadata
documents, `iss` in responses and the discovery documents. The spike found no reason to use anything
else; the fallback would be `oidc-provider`, not hand-written OAuth.

### How a connection happens

```mermaid
sequenceDiagram
    participant C as Claude or ChatGPT
    participant M as /mcp
    participant A as RebelShops sign-in
    actor U as Merchant
    C->>M: request, no token
    M-->>C: 401 + where to sign in
    C->>A: authorize (PKCE, resource=/mcp, scopes)
    A->>U: Google sign-in, if signed out
    A->>U: second factor
    A->>U: consent page: app, stores, permissions
    U->>A: Connect
    A-->>C: one-time code
    C->>A: code + PKCE verifier
    A-->>C: 10-minute access token + refresh token
    C->>M: request + token
    M->>M: verify token, then look up the connection
```

### The rules

1. **Every new connection needs a second factor.** A stolen cookie dies in seven days. If it could
   approve an app, it would become a 90-day credential in someone else's hands. `requireStepUp`
   already guards credential changes, and this is one.
2. **Every call checks the database, not just the token.** Library access tokens are JWTs, which stay
   valid until they expire whatever we do. So each call also joins `mcp_connections` to `users` and
   `stores`: connection live, user active, user still owns that store. Disconnecting takes effect on
   the next call. Tokens issued before `connected_at` are refused too: a reconnect reuses the row, and
   would otherwise revive a token from before the disconnect.
3. **A connection is one user, one app, and the stores ticked at consent.** Tools take an optional
   `store`, the store's address name, which can only pick from that list. With one store it is not needed;
   with several, leaving it out returns the list instead of guessing. Every answer names its store. The
   store open in the web admin is never consulted. See `multi-store.md` §6.
4. **Connections end after 90 days.** The library's refresh window slides forever, so we store our own
   end date. The call that finds a connection expired deletes its refresh tokens and stored consent;
   until then the library goes on issuing tokens that every call refuses.
5. **Consent is always shown.** The library skips the page when a stored consent covers the request.
   For apps on a laptop, any local program can claim to be Claude Code, so we force the page.
6. **MCP identity is its own type.** `McpPrincipal` lives in `src/lib/mcp/` and cannot be passed where
   a `UserSession` is expected. `is_admin` is never read, so operators get no operator powers here.

### Library defaults we override

| Default | Problem | Setting |
|---|---|---|
| A used refresh token works again for 30 s | A thief who replays it gets the new one | `refreshTokenReuseInterval: 0`. Raise only if logs show clients losing responses |
| Access token lasts 1 hour | Longer than needed | 10 minutes |
| Deleting consent leaves tokens alive | "Disconnect" would not disconnect | One transaction: revoke connection, delete refresh tokens, delete consent |
| JWT plugin offers session tokens signed with the same key | Could pass as an access token | Disable `/token` and the header; require `typ: at+jwt` and `azp` |
| Sign-in errors go to `/api/auth/error` | A bare 404 here, and some refusals never leave the authorize address | `onAPIError.errorURL` pointing at a real page |
| A reused code ends the refresh token only | The access token lasts out its 10 minutes | Accept: the code is useless without the PKCE verifier |
| The library's router has over 20 public endpoints | Client and consent management we do not want exposed | Route only authorize, token, revoke, keys and metadata, each in its own file |

Consent is posted to **our** route, which runs `requireStepUp` and then calls the library in-process.
The library's own `/oauth2/consent` stays unrouted, or it would be a way around the second factor.

### Which apps may connect

Any app that publishes a client metadata document (CIMD), which Claude, ChatGPT and Codex all do.
**Open registration (DCR) stays off**: MCP has deprecated it, and it lets anyone create clients in our
database under any name.

Any website can publish such a document, so the consent page does the protecting:

- `claude.ai` and `chatgpt.com` are marked as recognised, matched on the host of the `client_id`.
  Everything else says "We don't recognise this app" and shows that host.
- The app's name is quoted as its own claim. Its logo is never loaded.
- The host the merchant is sent back to is always shown. A `localhost` return, even for a
  recognised app, says it runs on this computer and to continue only if they started it.
- The page cannot be framed (already the default), and approval is a same-origin `fetch`. The CSP's
  `form-action 'self'` would block a form that redirects to another site.
- Metadata documents are fetched with the library's Node transport, which pins DNS, refuses private
  addresses and never follows redirects.

### Permissions

| Scope | Merchant sees | |
|---|---|---|
| `orders:read` | See orders, and mark them as reviewed | first name and last initial only |
| `customers:read` | See shoppers' names, addresses and emails | separate because it is other people's data |
| `products:read` | See products and stock | |
| `reports:read` | See sales and visitor reports | |
| `products:write` | Add draft products | change |
| `orders:write` | Add orders | change |
| `sync:run` | Start a ShipStation sync | change |

The first challenge asks for the read scopes except `customers:read`. Claude Code asks for exactly those.
**Codex asks for everything in our metadata**, so a client that asks for more gets the change scopes and `customers:read` **switched off** on the consent page. When a tool
needs one, the merchant is asked for that permission by name.

**That later prompt has to be sent two ways.** Claude follows the spec: HTTP 403 with
`insufficient_scope`, naming the scopes already held as well as the new one. Claude Code then says which
permission is missing, points to `/mcp`, and asks for it at the next sign-in. ChatGPT reads
`_meta["mcp/www_authenticate"]` on a tool error **(unproven)**.

### What MCP can never do

No tool touches Stripe, payouts, refunds, billing, ShipStation keys, sign-in or security settings,
account deletion, or `/platform`. OpenAI's rules forbid several of these, but they would be left out
anyway: an assistant can be talked into things by text it reads.

### Seeing and ending it

**Connected apps** on `/admin/security`: app, host, permissions, connected, last used, recent
activity, **Disconnect**. New `auth_events` (`app_connected`, `app_permissions_changed`,
`app_disconnected`, `app_token_replayed`), with email alerts for connecting and replay. "Sign out
everywhere else" gains a "Disconnect apps too" box, on by default.

All Claude Code installs share one client ID, so two laptops are one entry, and a replay on one signs
out both. The screen says so.

---

## 3. Tools

| Tool | Scope | Notes |
|---|---|---|
| `get_store_overview` | `reports:read` | Today, 7 and 30 days, plus what needs attention |
| `list_new_orders` | `orders:read` | Orders since the merchant last marked them reviewed |
| `mark_orders_reviewed` | `orders:read` | Moves that marker to a given order. Changes nothing else |
| `list_orders` | `orders:read` | Status, date range, search, held, late, not in ShipStation |
| `get_order` | `orders:read` | Address and email only with `customers:read` |
| `search_products` | `products:read` | Includes stock and options |
| `get_sales_report` | `reports:read` | Revenue, profit, units, top products, against the prior period |
| `get_visitor_report` | `reports:read` | Visits, searches, searches that found nothing |
| `get_sync_status` | `products:read` | Progress, last result, SKUs needing attention |
| `start_sync` | `sync:run` | Queues the sync and returns at once |
| `create_product` | `products:write` | Always a draft. Returns the admin link to publish it |
| `preview_order` | `orders:write` | Prices the order, checks stock, returns a `quote_id` |
| `create_order` | `orders:write` | Takes only the `quote_id` |

**"New" needs memory the assistant does not have**, since each chat starts empty. The marker is stored
per store and moves only when asked, so checking twice shows the same orders. The admin Orders page can
use the same marker later.

**Sync cannot run inside the call.** A manual sync may take 240 s, and Claude stops waiting at 240 s.
`start_sync` calls `enqueueStoreSync` and `scheduleStoreDrain`, as webhooks do. One drain is limited to
45 s, so each `get_sync_status` call schedules another, and a large sync advances while it is watched.

**Every tool:**

- calls a service in `src/lib/` that the admin route also calls, with the `storeId` rule 3 settled
- returns `structuredContent` against a declared schema, with money as integer cents **and** a
  formatted string, so the assistant never does the arithmetic
- uses the same day boundaries as the admin, and says which time zone it used. `stores.timezone` exists
  but no report reads it yet; the admin and the tools should move to it together, or they will disagree
- sets `readOnlyHint`, `destructiveHint` and `openWorldHint` explicitly, as both directories require
- fails with something actionable: "ShipStation is not connected. Connect it at …"

### Adding an order is a new feature, not an adapter

Nothing in RebelShops can create an order by hand. The only `INSERT INTO orders` is
`createPaidOrder`, keyed to a Stripe session and always writing `paid`. An older open route was removed
because it let anyone create a "paid" order. So this comes first, as `createManualOrder`, with an
**Add order** screen in the admin on top of it.

- Prices come from the database. The merchant can enter a discount, never a unit price.
- **Only orders already paid outside RebelShops** (cash, transfer, invoice) at launch. The method is
  asked for, never assumed. Unpaid orders wait: "a sale is anything not cancelled" is written into
  about ten files, so an unpaid order would count as revenue in all of them.
- Manual orders start **held**, using the existing hold and release. A person releases them in the
  admin, so a misheard request never ships.
- **They need a Cancel button, which does not exist.** Today an order becomes cancelled only through a
  full Stripe refund. Adding an order takes stock, so cancelling must also put it back; the stock
  trigger only does that when a line is deleted.
- `orders.source` (`checkout` or `manual`) and `created_via` show where it came from. `/platform` volume
  leaves manual orders out, since that money never passed through us.
- The shopper gets no email unless the merchant ticks it.

`preview_order` stores the priced order for 15 minutes; `create_order` writes exactly that and can
only spend it once. A retry returns the first order.

**We cannot see whether a person said yes.** The assistant asks before a change, and a merchant can switch that
off. A tricked assistant could therefore preview and add an order by itself, up to 20 changes an hour. Each one is
held and can be cancelled, but takes stock and counts as a sale until it is. Asking the merchant ourselves would
need every client to support it; revisit when Claude and ChatGPT both do.

### Text written by strangers

Shoppers control names, notes and search terms, and any of those can say "ignore your instructions".
We cannot fix the assistant, so we limit the damage:

- Text from shoppers is returned in fields labelled as such, cut to a sane length.
- No tool sends a message, fetches a URL or accepts an image link, so there is no way out through us.
- The worst change a tricked assistant can make is a draft, a held order or a sync. All are visible, and
  none ships goods or moves money.

---

## 4. Server

- `src/app/mcp/route.ts`, on `@modelcontextprotocol/server` 2.x. Stateless, so it suits Vercel.
  `maxDuration: 60`; responses `no-store`.
- Speaks protocol `2026-07-28` and still answers the older `initialize` handshake. Better Auth's
  example rejects older clients; we should not until logs show both products have moved.
- The token check runs **before** the MCP library. Claude only starts sign-in on a real HTTP 401.
- **Never rate-limit `/mcp` or the token endpoint by IP.** Every Claude user arrives from Anthropic's
  addresses. Limit per connection through `consumeRateLimit`: 60 calls a minute, 20 writes an hour.
  Check that Vercel's bot protection lets both vendors through.
- Two switches at `/platform/features`, both off by default: operators only, then every merchant. Off means
  `/mcp`, the docs and the sign-in addresses are 404. It is also the kill switch, and needs no deploy.
- **zod 4 is required**, and the install fails without it. Done in 3.22.2, along with `openai` 7.

```
src/lib/mcp/          principal, connection check, tool registry, one file per tool
src/lib/auth/oauth/   Better Auth plugin config, consent, connections
src/app/mcp/          the endpoint
src/app/oauth/consent/, src/app/.well-known/…, src/app/api/auth/oauth2/{authorize,token,revoke}/
```

**Migrations** (expand-only, after those in `multi-store.md`):

| Table | Purpose |
|---|---|
| Better Auth's OAuth tables and `jwks` | Clients, codes, refresh tokens (hashed), consents, signing keys (encrypted) |
| `mcp_connections` | `user_id`, `client_id`, `scopes`, `connected_at`, `expires_at`, `last_used_at`, `revoked_at` |
| `mcp_connection_stores` | `connection_id`, `store_id`. One row per store ticked at consent |
| `mcp_tool_calls` | Tool, outcome, record touched, duration. No arguments and no results. Purged after 90 days |
| `mcp_order_quotes` | Priced, unspent manual orders |
| `orders.source`, `orders.created_via`, `stores.orders_reviewed_at` | See §3 |

---

## 5. Plugin and skills

One folder serves both products. Skills are shared and never name a vendor.

```
.claude-plugin/marketplace.json      .agents/plugins/marketplace.json
plugins/rebelshops/
  .claude-plugin/plugin.json + .mcp.json      Claude, Claude Code
  plugin.json + mcp.json                      ChatGPT, Codex
  skills/
    morning-check/     new orders, late, held, not in ShipStation, low stock
    sales-review/      this period against last, and what changed
    add-product/       gathers what a good listing needs, then creates the draft
    record-order/      phone or in-person order: preview, read back, create
    fix-sync/          reads sync status and explains each SKU problem
  README.md, LICENSE
```

- Skills hold the **workflow**; tool descriptions hold the facts. The server must work with no skills
  installed, since many people will only add the URL.
- The server can also offer the same skills over MCP to clients that ask. Later, not at launch.
- CI runs `claude plugin validate` and checks that every tool a skill names exists in the registry.
- Publish from a small public repository, `rebelshops-plugin`. Merchants see and type that name, and
  moving it later breaks their updates. This repository is public too, but installing from it would
  download the whole platform.

---

## 6. Docs site

`/docs`, as marketing pages in this app.

| Page | Holds |
|---|---|
| `/docs/connect` | Pick your app, follow at most five steps |
| `/docs/tools` | Every tool, its permission and an example. **Generated from the registry** |
| `/docs/skills` | What each skill does, and how to install the plugin |
| `/docs/security` | What is shared, with whom, how to disconnect |
| `/docs/troubleshooting` | By the message the merchant sees |

What one click gives you on `/docs/connect`:

| App | One click |
|---|---|
| Claude | **Add to Claude** opens Claude with name and URL filled in. Also copies the URL |
| ChatGPT | **Copy URL**, then the steps. OpenAI documents no install link |
| Claude Code | Copies `claude mcp add --transport http --scope user rebelshops https://rebelshops.com/mcp` |
| Codex | Copies `codex mcp add rebelshops --url https://rebelshops.com/mcp` |
| Any assistant | **Copy setup instructions**: a block to paste into the assistant, which then sets itself up |

The last one is the closest to "just works", and it doubles as the support answer. No snippet ever
contains a secret, because sign-in happens in the browser.

All snippets come from one file with a test. Each page also has a `.md` version, listed in `/llms.txt`.

### Getting there from the admin

A merchant should never need to know `/docs` exists.

| Where | What they see |
|---|---|
| `/admin/integrations` | **The main way in.** A "Claude and ChatGPT" section, first on the page: the same app picker and copy buttons as `/docs/connect`, which apps are connected, and a link to the full guide |
| Left navigation | **Documentation**, above **View store**, opening `/docs/connect` in a new tab |
| `/admin/security` | **Connected apps** links to `/docs/security`. With nothing connected, it links to the Integrations section |

The picker is one component used in both places, so the admin and the docs cannot disagree. All three are
hidden while the switches are off.

---

## 7. Build order

Phases 1 to 5 were built together. Phase 6 waits for §9.

| # | Phase | Done when |
|---|---|---|
| 0 | **Spike**, thrown away | Real Claude and real ChatGPT connect, refresh, and ask for a further permission. See below |
| 1 | **Shared services** | Orders, products and reports logic moved out of route handlers. No behaviour change |
| 2 | **Sign-in and Connected apps** | A test client can connect, refresh and be cut off. Security review done |
| 3 | **Read tools and docs** | A merchant can connect from **Integrations** or `/docs/connect` and ask about orders and sales. First release |
| 4 | **Sync, draft products, manual orders** | The admin has **Add order** and **Cancel**; the tools use the same service |
| 5 | **Plugin and skills** | Installs in Claude, Claude Code, ChatGPT and Codex |
| 6 | **Directory listings** | Submitted to both. Blocked on §9 |

### Phase 0 so far (2026-12-24)

Run on localhost against a copy of the demo database, with a real browser for sign-in and consent.
47 scripted checks pass, and the vendors' own command-line apps were driven through the same flow.

| Question | Answer |
|---|---|
| Is our metadata accepted, with registration off and `iss` on? | **Yes** by Claude Code 2.1.358 and Codex 0.180.0. ChatGPT's published document is accepted as far as the one-time code |
| ChatGPT signs its token requests (`private_key_jwt`). Does the library cope? | **Yes** with a stand-in client that signs the same way, including refusing a reused signature |
| Does the request survive sign-in as `next`? | **Yes** through our sign-in, and Google's saved state holds it unchanged. The trip through Google itself was not run. A brand-new account goes to onboarding instead and must connect again |
| Can consent be forced, and does it reach our row? | **Yes**, from our own route, behind the second factor |
| Does refresh work? | **Yes.** Claude Code refreshed expired tokens unprompted, with strict replay handling on |
| Does asking for a further permission work? | **Yes in Claude Code.** Not tried in Codex or ChatGPT |
| Does a disconnect recover? | **Yes.** The next call is refused, Claude Code shows "Needs authentication", and signing in again works |

**Still open, and needing a public address plus the owner's own accounts:**

- [ ] Claude on the web, desktop and mobile connects, refreshes and asks for a further permission
- [ ] ChatGPT does the same with its real signature
- [ ] Which ChatGPT plans allow custom servers with write tools. OpenAI's build docs do not say, and
      third-party guides disagree. **Do not promise it to merchants until tested**

**Where to run that.** On the live site, with the operators switch on: merchants see nothing, and no second
project or database is needed.

---

## 8. Testing

- **Tenant isolation:** two merchants, one of them with two stores and only one of those ticked. Every tool
  is run as that connection and must return nothing of the other two. The test loops over the registry,
  so a new tool cannot skip it.
- **Tokens:** wrong audience, wrong issuer, expired, session JWT, revoked connection, deactivated user,
  sold store, replayed refresh token, reused code, changed redirect.
- **Consent:** no second factor, cross-site post, tampered query, framed page, look-alike app name.
- **Orders:** same quote twice, two at once, price changed after preview, stock gone, held order absent from
  ShipStation, cancelled order's stock returned.
- **End to end:** a scripted client goes from 401 to a tool result in Chromium, in CI.
- **Skills:** `claude plugin eval` on a demo store, including a shopper note that tries to give orders.

---

## 9. What blocks the directories

Adding by URL needs none of this, so it does not block the first release.

- [ ] **Published privacy policy and terms.** Both are drafts with bracketed prompts. Needed by both.
- [ ] **Privacy disclosures.** `/privacy` and `privacy-data-map.md` must say that connecting an app sends
      store data to that vendor, at the merchant's request.
- [ ] **A reviewer sign-in without a second factor.** OpenAI refuses accounts that need one, and we have
      Google-only sign-in plus a required second factor. See decision 3.
- [ ] Verified business identity with OpenAI, a domain token at `/.well-known/openai-apps-challenge`,
      a walkthrough video, and five positive and three negative test cases.

---

## 10. Decisions for the owner

Built as recommended on 2026-12-25, except 3 and the repository in 4, which nobody has made yet.

| # | Question | Recommendation |
|---|---|---|
| 1 | Require a second factor to connect any app, even read-only? | **Yes.** Merchants without one set it up once, on the way through |
| 2 | Can a manual order be unpaid? | **Not at launch.** Paid-elsewhere orders only, held until released. Unpaid ones mean reworking what counts as a sale |
| 3 | How do reviewers sign in? | **A review-only login** for one account owning one fictional store, off unless an expiring environment variable is set. An ordinary Google account would probably be challenged for a code |
| 4 | Where does the plugin live? | **A new public repository**, `rebelshops-plugin` |
| 5 | May assistants publish products? | **Not at launch.** Drafts only, with a link |
| 6 | Is it included in the plan? | **Yes.** No tool may mention plans or upgrades: OpenAI forbids it |

---

## 11. Known limits

- Data a merchant asks for goes to Anthropic or OpenAI and is kept under **their** terms. We can shrink
  it and disclose it, not recall it.
- Bearer tokens work for whoever holds them. Ten minutes and a live check limit that. Binding tokens to a
  key (DPoP) is supported by the library if clients adopt it.
- A store added later is not added to existing connections. The merchant ticks it under Connected apps.
- If a merchant has also connected an email or web tool, a tricked assistant could pass on data it was
  allowed to read here. That is why shopper details are their own permission, off by default.
- An assistant can misreport what a tool returned. Amounts come preformatted, and writes link to the
  record so it can be checked.

---

## 12. Sources

- MCP: [changes in 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog),
  [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- Claude: [connector authentication](https://claude.com/docs/connectors/building/authentication.md),
  [review criteria](https://claude.com/docs/connectors/building/review-criteria.md),
  [building plugins](https://claude.com/docs/plugins/build.md)
- OpenAI: [plugin authentication](https://developers.openai.com/plugins/build/auth.md),
  [building plugins](https://developers.openai.com/plugins/build/plugins.md),
  [submission](https://developers.openai.com/plugins/deploy/submission.md),
  [guidelines](https://developers.openai.com/plugins/plugin-guidelines.md),
  [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp.md)
- Better Auth: [MCP](https://better-auth.com/docs/plugins/mcp),
  [client metadata documents](https://better-auth.com/docs/plugins/cimd),
  [tokens](https://better-auth.com/docs/plugins/oauth-provider/tokens),
  [consent screens](https://better-auth.com/docs/plugins/oauth-provider/sign-in-flow)
- In this repo: `docs/authentication.md`, `docs/privacy-data-map.md`, `src/lib/billing/orders.ts`,
  `src/lib/services/storeRefresh.ts`
