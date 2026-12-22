-- Migration 044: Google-only sign-in, revocable sessions, step-up MFA, auth audit log.
--
-- Sessions were seven-day JWTs nothing could revoke. They are now rows, so signing out,
-- deactivating a user, or "sign out everywhere" takes effect on the next request.
--
-- **Expand only.** The build command migrates *before* the new code is live, so the previous
-- deployment keeps serving against this schema. `users.password_hash` therefore becomes nullable
-- rather than being dropped: no code reads it any more, each hash is erased the first time its owner
-- signs in with Google, and a later migration can drop the column once this release has settled.
--
-- Better Auth (src/lib/auth/auth.ts) owns auth_sessions, auth_accounts and auth_verifications. The
-- rest belong to src/lib/auth/**. Guarded so a re-run is a no-op; the runner supplies the transaction.

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS image_url TEXT;

UPDATE users SET display_name = trim(concat_ws(' ', first_name, last_name)) WHERE display_name IS NULL;

-- Google addresses are looked up in lower case, so a mixed-case row would be missed and its owner
-- given a second, empty account. Rows whose lower-case form is already taken are left for a human.
UPDATE users u
   SET email = lower(u.email)
 WHERE u.email <> lower(u.email)
   AND NOT EXISTS (SELECT 1 FROM users o WHERE o.id <> u.id AND lower(o.email) = lower(u.email));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users GROUP BY lower(email) HAVING count(*) > 1) THEN
    RAISE WARNING 'users has addresses differing only by case; users_email_lower_key not created';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS auth_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token           TEXT NOT NULL UNIQUE,
  expires_at      TIMESTAMPTZ NOT NULL,
  ip_address      TEXT,
  user_agent      TEXT,
  -- When this session last proved a second factor. Belongs to the session, not the user: passing
  -- MFA on a laptop says nothing about whoever holds a cookie stolen from a phone.
  mfa_verified_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions (expires_at);

-- `account_id` is Google's `sub`. That, not the email, is the identity once linked. Token columns
-- exist because the library's schema has them; auth.ts blanks them, so nothing is ever stored there.
CREATE TABLE IF NOT EXISTS auth_accounts (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_id              TEXT NOT NULL,
  account_id               TEXT NOT NULL,
  access_token             TEXT,
  refresh_token            TEXT,
  id_token                 TEXT,
  access_token_expires_at  TIMESTAMPTZ,
  refresh_token_expires_at TIMESTAMPTZ,
  scope                    TEXT,
  password                 TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id),
  -- One Google identity per user. A second Google account presenting the same address (a recycled
  -- mailbox, say) must not be able to attach itself to an existing merchant.
  UNIQUE (user_id, provider_id)
);

CREATE TABLE IF NOT EXISTS auth_verifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier TEXT NOT NULL,
  value      TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_verifications_identifier ON auth_verifications (identifier);
CREATE INDEX IF NOT EXISTS idx_auth_verifications_expires ON auth_verifications (expires_at);

CREATE TABLE IF NOT EXISTS auth_passkeys (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key    BYTEA NOT NULL,
  counter       BIGINT NOT NULL DEFAULT 0,
  transports    TEXT[] NOT NULL DEFAULT '{}',
  name          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_auth_passkeys_user ON auth_passkeys (user_id);

CREATE TABLE IF NOT EXISTS auth_totp (
  user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_encrypted TEXT NOT NULL,
  -- NULL until a first correct code. An unconfirmed secret is not a factor.
  confirmed_at     TIMESTAMPTZ,
  -- Highest 30-second step ever accepted, so a code observed in use cannot be used again.
  last_used_step   BIGINT NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_backup_codes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);

-- One outstanding WebAuthn challenge per session and purpose; deleted as it is read.
CREATE TABLE IF NOT EXISTS auth_challenges (
  session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('register', 'verify')),
  challenge  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (session_id, purpose)
);

-- Security-relevant events. `user_id` is SET NULL so deleting an account does not erase its history.
CREATE TABLE IF NOT EXISTS auth_events (
  id         BIGSERIAL PRIMARY KEY,
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  event      TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  metadata   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_events_user ON auth_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_events_created ON auth_events (created_at);

-- Fixed-window counters shared by every serverless instance (src/lib/auth/rate-limit.ts).
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits (reset_at);
