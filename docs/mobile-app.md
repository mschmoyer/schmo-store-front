# The iPhone and iPad app

`mobile/` is the merchant's app: today's sales, orders to ship, stock, new-order alerts, and switching between
stores. It is its own npm package (Vite, React, Capacitor 8), left out of the Next.js build, lint, typecheck and
Vercel upload.

The screens ship inside the app, so **an old copy keeps calling the API after you deploy**. Do not rename or remove
a field `mobile/src/lib/types.ts` reads.

## Pieces

| Piece | Where |
|---|---|
| Screens | `mobile/src/screens`, held together by `mobile/src/App.tsx` |
| What they read | `src/app/api/mobile/**` and `src/lib/mobile/**`, plus the admin routes for orders, stock and sync |
| Sign-in | `src/lib/auth/mobile.ts`, `src/app/api/auth/mobile/**`, `mobile/ios/App/App/AuthPlugin.swift` |
| Alerts | `src/lib/push/order-alerts.ts` (what and to whom), `src/lib/push/apns.ts` (delivery) |

**Signing in.** The app opens `/api/auth/mobile/authorize` in the system's sign-in sheet, because Google refuses
an app's own web view. That leads to the ordinary `/login`, then back to `rebelshops://auth?code=…`. The code works
once, for whoever holds the PKCE verifier. The app swaps it for a session token and keeps that in the Keychain.

**Alerts.** Taking a payment queues a `merchant_alert` job, so alerts do not wait for the ShipStation sync. Only
orders placed on RebelShops stores alert. Each phone gets one alert per order, however often the job runs.

## Trying it in a browser

With `npm run dev` running at the repository root:

```bash
cd mobile && npm install && npm run dev
```

Open http://localhost:5199. The sign-in sheet exists only in the iOS app, so put a session token in
`localStorage['rebelshops.dev-token']`. To get one, sign in at
`/api/auth/mobile/authorize?challenge=<S256 challenge>` and post the code and verifier to `/api/auth/mobile/token`.
Alerts, haptics and the Keychain do nothing in a browser.

## Building it

Needs a Mac with Xcode 26 and Node 22.

```bash
cd mobile && npm install && npm run ios:open
```

Run that again after any change: it rebuilds the screens, copies them into the Xcode project and opens it. For a
server other than rebelshops.com, set `VITE_API_ORIGIN` to its https address first.

## App icon and launch screen

Run `node mobile/tools/ios-artwork.cjs` from the repository root after changing the brand. It uses the root
dependencies to draw the three icon appearances and the launch artwork in `mobile/ios/App/App/Assets.xcassets`.
It also writes `public/brand/app-{field,lockup}.svg` for the bundled screens and the mobile sign-in sheet.
Commit the generated files. Both iOS and Capacitor use `LaunchScreen.storyboard`. Check iPhone portrait and
iPad portrait, landscape and narrow windows.

## Once, before the first upload

1. **App ID.** At developer.apple.com, register `com.rebelshops.admin` with **Push Notifications**. Xcode does this
   itself the first time you run on a phone, if your account may. The ID is permanent after the first upload.
2. **Push key.** Same site, **Keys**: create one with Apple Push Notifications service (APNs), for sandbox and
   production. The `.p8` downloads once.
3. **Server.** In Vercel, for Production, set `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY`, then redeploy.
   Until then Store > Alerts in the app says alerts are not set up.
4. **App Store Connect.** Create the app with that bundle ID.

Then in Xcode: **Product > Archive**, **Distribute App**, **TestFlight**. Raise `version` in `mobile/package.json`
for each release; Xcode raises the build number.

## Before a public release

Apple generally asks for these. TestFlight with your own team does not need them.

- A second sign-in option beside Google, such as Sign in with Apple.
- A way to delete the account from inside the app.
