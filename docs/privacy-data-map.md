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
| Order alerts through Apple: store name, total and items, never the shopper. Phone address deleted with the session | `lib/push/**`, `push_devices` (migration 057) |
| Store visits and visit IDs, hashed IP, DNT and GPC honoured | `lib/analytics/storefront-clicks.ts`, `hooks/useStorefrontClickTracking.ts` |
| AI tools send store and product text, no orders | `api/admin/ai/**`, `lib/prompts/**` |
| YouTube or Vimeo only after play is pressed. A linked video file or image loads from its own host | `components/ui/Image.tsx`, `store/sections/VideoFacade.tsx`, `lib/storefront-theme/video.ts`, `next.config.ts` CSP |
| Not in the policy: importing a web page contacts that site from our server, and its images load in the merchant's browser without a referrer. Nothing about the merchant is sent | `lib/net/public-fetch.ts`, `components/admin/catalog/from-page/PageImages.tsx` |
| Where and when a photograph was taken is removed on upload. Photographs uploaded before 3.31.0 keep it | `lib/media/metadata.ts` |
| Application servers in the US | `vercel.json` (`iad1`) |

## Gaps between the code and any policy

- [ ] **Nothing expires.** No scheduled job deletes orders, unpaid checkouts, stored Stripe events,
      visits or security records. A published retention period needs a purge job behind it.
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
