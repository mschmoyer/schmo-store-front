# Privacy data map

What `/privacy` says, and the code that makes it true. Change a data flow, change both.
Owner decisions live in `src/components/marketing/data/legal.ts`.

| Claim | Where |
|---|---|
| Account details, password hash | `api/onboarding/account`, `users` |
| Google profile, no tokens kept; sign-in and security records | **PR 18 only**: `lib/auth/auth.ts`, `lib/auth/events.ts`, migration 044 |
| ShipStation key or sign-in tokens; deleted on disconnect. No password reaches us | `lib/shipstation/credentials.ts` (`deleteIntegration`) |
| Shopper details saved before payment | `api/checkout/session` → `checkout_sessions`, and the email in `coupon_reservations` when a code is used |
| Full card number never reaches us | Stripe-hosted Checkout, `api/checkout/session`, `api/billing/checkout` |
| Stripe's payment records are kept whole | `lib/billing/webhook-events.ts` (`webhook_events.payload`) |
| Order sent to ShipStation | `lib/shipstation/orderPush.ts` |
| Order and security emails sent through Resend | `lib/email/**`, `lib/auth/events.ts` |
| Store visits and visit IDs, hashed IP, DNT and GPC honoured | `lib/analytics/storefront-clicks.ts`, `hooks/useStorefrontClickTracking.ts` |
| Our own AI tools send store and product text, no orders | `api/admin/ai/**`, `lib/prompts/**` |
| Connected assistants: what a connection stores, and that calls are recorded without their input or answer | `mcp_connections`, `mcp_connection_stores`, `mcp_tool_calls`, `lib/mcp/calls.ts` |
| What an assistant is sent, and that shoppers' details need `customers:read` | `lib/mcp/tools/**` (`customerName` in `orders.ts`), `lib/mcp/server.ts` |
| A connection ends after 90 days or on disconnect. Its row is deleted 90 days later, and each call after 90 | `lib/auth/oauth/tokens.ts` (`CONNECTION_DAYS`), `lib/mcp/connections.ts`, `lib/auth/purge.ts`, run by `api/cron/coupon-sweep` |
| Orders a merchant adds by hand | `lib/billing/manual-orders/**`. A priced preview also holds the shopper's details, in `manual_order_quotes`. One that was never added is deleted by the first daily run a day after it lapses (`deleteLapsedQuotes`) |
| YouTube or Vimeo only after play is pressed. A linked video file or image loads from its own host | `components/ui/Image.tsx`, `store/sections/VideoFacade.tsx`, `lib/storefront-theme/video.ts`, `next.config.ts` CSP |
| Not in the policy: importing a web page contacts that site from our server, and its images load in the merchant's browser without a referrer. Nothing about the merchant is sent | `lib/net/public-fetch.ts`, `components/admin/catalog/from-page/PageImages.tsx` |
| Where and when a photograph was taken is removed on upload. Photographs uploaded before 3.31.0 keep it | `lib/media/metadata.ts` |
| Application servers in the US | `vercel.json` (`iad1`) |

## Gaps between the code and any policy

- [ ] **Most things never expire.** No scheduled job deletes orders, unpaid checkouts, stored Stripe
      events or visits. A published retention period needs a purge job behind it.
- [ ] **No account deletion or export.** Requests would be handled by hand in the database.
- [ ] **`STOREFRONT_CLICK_IP_SALT` has a public fallback.** Unless it is set in production, a hashed
      IP can be confirmed by anyone with the table and a guess.
- [ ] **`visitors` stores raw IPs.** No page calls `POST /api/visitors` any more, but the route still
      accepts writes and old rows may remain. Remove the route and clear the table, or disclose it.
- [x] The home page tracker is gone. It created IDs whatever the browser asked, and saved nothing.
      Stores no longer create IDs either when the browser asks not to be tracked.
- [x] A store that had not connected Stripe charged on the platform's own account. Checkout now
      refuses instead (`billing/payment-readiness.ts`).
- [ ] **Connected charges are destination charges**, so refunds, disputes and Stripe fees fall on the
      platform balance first. Settle this before writing the refund and liability terms.
- [ ] **Cancelling does not take a storefront offline.** Entitlement is only read by billing screens.
- [ ] **Storefronts link to no privacy policy**, RebelShops' or the merchant's.
- [ ] **Sign-up does not mention the terms.** Whether it must is a legal question.
