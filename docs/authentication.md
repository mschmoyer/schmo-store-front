# Authentication

Google is the only way to sign in. There are no passwords. A second step (passkey, authenticator app
or backup code) is required before anything that touches money or credentials. A signed-in merchant can also
[connect an app](#connected-apps) such as Claude or ChatGPT.

## Setting up Google sign-in

Nobody can sign in to a deployment until this is done.

1. In [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. **Google Auth Platform → Branding**: app name `RebelShops`, support email, home page
   `https://rebelshops.com`, authorised domain `rebelshops.com`.
3. **Audience**: *External*, then **Publish app**. Left in *Testing*, only listed test users can sign in.
4. **Data access**: `openid`, `email` and `profile` only. These need no Google review.
5. **Clients → Create client → Web application**, with this authorised redirect URI, exactly:

   ```
   https://rebelshops.com/api/auth/callback/google
   ```

   The host must match `NEXT_PUBLIC_APP_URL`.
6. In Vercel, for **Production**, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and
   `NEXT_PUBLIC_APP_URL=https://rebelshops.com`, then redeploy.

Preview deployments cannot sign in: Google does not accept wildcard redirect URIs, and the
development sign-in does not exist in a build. Test signed-in changes locally.

## How it works

| Piece | Where |
|---|---|
| Google OAuth (Better Auth) | `src/lib/auth/auth.ts`. Only its Google callback and what [connected apps](#connected-apps) need are routed, each in its own file; every other endpoint it has is unreachable. |
| Sessions | `auth_sessions`, read on every request by `src/lib/auth/session.ts`. Seven days, absolute. Deleting the row signs the device out at once. |
| Cookie | `__Secure-rebelshops.session_token`: HttpOnly, SameSite=Lax, signed. No token is ever visible to a script. |
| Cross-site protection | `getSessionFromRequest` treats a write from another origin as signed out, so every route that authenticates is covered. |
| Second step | `src/lib/auth/mfa/`. Passkeys, TOTP (AES-encrypted, each code usable once), hashed backup codes. |
| Audit trail | `auth_events`, kept a year, shown at `/admin/security`. |
| Rate limits | `rate_limits` in Postgres, because serverless instances share no memory. |

Accounts are matched by Google's permanent account ID. Email is used once, to connect a Google
account to a store that existed before this. At that moment the old password and every earlier session
are deleted, because those addresses were never verified and may have been registered by someone else.

### When a second step is asked for

| Action | Rule |
|---|---|
| Connect or disconnect Stripe; reopen its onboarding | Within the last 10 minutes |
| Replace or remove a ShipStation key | Within the last 10 minutes (the first key, during signup, is exempt) |
| Add or remove a factor, new backup codes | Within the last 10 minutes; for the first factor, a Google sign-in within 15 |
| Connect an app, or change what one may do (not disconnecting it) | Within the last 10 minutes |
| Anything under `/platform` | Within the last 12 hours, always |

To guard another route, call `requireStepUp(session)` from `src/lib/auth/mfa/policy.ts` and send the
request with `fetchWithStepUp` from `@/components/auth`. The dialog and the retry are handled. If the
request carries something the user typed, name it: `{ unsaved: 'Your new ShipStation key' }`.

### What the person sees

The request waits while the dialog (`StepUpHost`) asks, and is sent again once they pass. An account with
no factor adds one in that same dialog, backup codes included, so what they typed is still on the page.

One case has to leave the page: a first factor needs a Google sign-in under 15 minutes old. The dialog
says first that anything unsaved must be entered again, and `?two-step=setup` reopens setup on return.
**Do not carry the typed value across.** A key in browser storage or a URL outlives the reason for it, and
any injected script could read it. `SecondStepNotice` is the alternative: it says so before they type.

### Why the second step is not Better Auth's plugin

Its two-factor plugin guards password sign-ins, and there are none. What is needed here is a check at
the moment of a sensitive action. That is a small module of our own over two well-used libraries
(`@simplewebauthn/server`, `otpauth`), with its rules pinned in `src/lib/auth/__tests__/mfa.test.ts`.

## Connected apps

Claude, ChatGPT and other assistants reach a store through `/mcp`. Better Auth is their authorization server
(OAuth 2.1), set up in `src/lib/auth/oauth/plugins.ts`. The design and its reasons are in
`docs/plans/mcp-server.md` §2.

It exists only while `mcp_operators` or `mcp_everyone` is on in `/platform/features`. With both off, every
address below is a 404 and no screen mentions it.

| Address | What |
|---|---|
| `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server/api/auth` | How an app finds out where to sign in. Cut down to what we route |
| `/api/auth/oauth2/authorize` | Sign-in if needed, then always the consent page, whatever the app asks |
| `/oauth/consent`, `POST /api/oauth/consent` | The question and the answer. Ours, because the answer needs a second step |
| `/api/auth/oauth2/token`, `/api/auth/oauth2/revoke`, `/api/auth/jwks` | Called by apps' servers. No cookie, no origin check, no limit by IP |
| `/oauth/error` | Why an app could not connect, in our words only |
| `/api/admin/connected-apps` | The list on `/admin/security`, and Disconnect |

**Never route the library's own `/oauth2/consent`.** It would approve an app with a stolen cookie alone. The
same goes for a `[...all]` route.

What makes access real is a row in `mcp_connections`, not the token. An access token lasts ten minutes
whatever happens, so `resolvePrincipal` (`src/lib/mcp/connections.ts`) reads the row on every call: live, under
90 days old, its owner active and still owning a ticked store. Ending the row works from the next request.

- **Any app may ask.** It publishes a document about itself, and its `client_id` is that document's address. We
  read it only when somebody signed in is asking, never for a stranger at the token endpoint.
- **An app's name is only its claim.** `apps.ts` decides what we say: the host it comes from, whether that is
  exactly `claude.ai` or `chatgpt.com`, and where the browser goes next.
- **A used refresh token that comes back ends the connection**, is recorded as `app_token_replayed` and
  emails the owner. All copies of Claude Code are one app, so this signs out every one of them.
- **Connecting, and changing what an app may do, emails the owner.** For the same reason: a stranger's laptop
  would look like another copy of an app they already use.
- **An app that signs itself out** right after being refused a permission is taken to be asking for it, and the
  consent page ticks and names it. Claude Code does this. The merchant still has to agree.

Tests drive the real library. `tests/fixtures/app-sign-in.ts` serves an app's document in place of its website,
and `tests/fixtures/mcp-client.js` puts the finished `"oauthClient"` row in the database for browser tests: the
library uses a row with no `clientDiscoveryId` as it stands. Neither needs anything in production code.

Upgrading a Better Auth package can need new columns. `schema.db.test.ts` fails when it does; write the
migration by hand and keep the library's camelCase names.

## Signing in locally

```bash
npm run setup:local   # database, demo data, .env.local
npm run dev:mock      # the app, plus an in-memory ShipStation
```

`/login` then has a **Development only** panel. Pick `demo@schmostore.com` (a merchant) or
`operator@rebelshops.test` (a platform operator), or type a new address to walk through signup. To
connect the mock ShipStation, use the key `mock-shipstation-key-for-local-use`.

The panel and its route need *all* of: `next dev`, `ALLOW_DEV_LOGIN=true`, a database on this machine,
and not running on Vercel. The first cannot be configured: `next build` replaces `NODE_ENV` with
`"production"`, so in a deployed build the route is a permanent 404 whatever its variables say.

## Recovering an account

Google handles a lost Google account. This is for someone who can sign in with Google but has lost
their passkey or phone **and** their backup codes. An attacker inside their Google account would send
the same request, so never act on the email alone.

1. Look up the store and contact the owner through a channel you **already** hold: the phone number on
   the store, or the ShipStation or Stripe contact. Not one supplied in the request.
2. Ask for something only the owner would know, such as their last payout amount and date in Stripe.
3. Wait 24 hours, and email the account address to say a reset was requested.
4. Run it without `--confirm` first, and check that it names the right account:

   ```bash
   DATABASE_URL=... node scripts/reset-mfa.js merchant@example.com
   ```

5. Add `--confirm`. It removes their factors, ends every session, disconnects every app, since an intruder may
   have approved one, and records the event.

For a merchant who has permanently lost their Google account, do steps 1–3, then change `users.email`
to their new address and delete their `auth_accounts` row. Their next sign-in links the new account.

## If something leaks

| Leaked | Do |
|---|---|
| One merchant's session | They open `/admin/security` → *Sign out all others*, leaving *Disconnect apps too* ticked |
| An app's access or refresh token | They disconnect the app at `/admin/security`. Both stop at the next request |
| `GOOGLE_CLIENT_SECRET` | Add a new secret in Google Cloud, deploy it, delete the old one. Sessions are unaffected. |
| `JWT_SECRET` | Rotate it. Everyone is signed out and every authenticator app must be set up again; passkeys and backup codes keep working. Then `DELETE FROM jwks;`: the key that signs app tokens is encrypted with the old secret, and no app can connect or refresh until a new one is made. |
| The database | `DELETE FROM auth_sessions;` signs everyone out, and `UPDATE mcp_connections SET revoked_at = now() WHERE revoked_at IS NULL;` disconnects every app. Cookies and tokens cannot be forged from it without `JWT_SECRET`. |

## Known limits

- Google does not say whether someone used two-step verification, so we never assume it.
- The content security policy still allows inline scripts, which Next.js needs without per-request
  nonces. It blocks foreign scripts, framing and form posts, not an injected inline script.
- `users.password_hash` still exists, unread. Drop it once this has been live long enough that nobody
  would roll back.
- An app that refreshes twice at once with the same token looks like a thief and is disconnected. Raise
  `refreshTokenReuseInterval` only if `app_token_replayed` shows it happening to real people.
- Email alerts need `RESEND_API_KEY` and `EMAIL_FROM`. Without them events are recorded, not emailed.
