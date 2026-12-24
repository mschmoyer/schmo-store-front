-- 048 — signing in to ShipStation instead of pasting an API key
--
-- A store holds one ShipStation credential: an API key, or the tokens from signing in. The two may be
-- for different accounts, so holding both would leave it to each query which one an order goes to.
--
-- "Is this store connected?" was spelled `api_key_encrypted IS NOT NULL` in eight queries.
-- `has_credentials` is the one spelling now, so a signed-in store is not reported as unconnected.

BEGIN;

ALTER TABLE public.store_integrations
  ADD COLUMN IF NOT EXISTS oauth_access_token_encrypted  TEXT,
  ADD COLUMN IF NOT EXISTS oauth_refresh_token_encrypted TEXT,
  -- NULL when ShipStation did not say. The token is then used until it is refused.
  ADD COLUMN IF NOT EXISTS oauth_expires_at              TIMESTAMPTZ,
  -- The registration the tokens were issued to: only it can renew them.
  ADD COLUMN IF NOT EXISTS oauth_client_id               TEXT,
  ADD COLUMN IF NOT EXISTS oauth_connected_at            TIMESTAMPTZ,
  -- Set when ShipStation refuses to renew. Only the merchant signing in again clears it.
  ADD COLUMN IF NOT EXISTS oauth_rejected_at             TIMESTAMPTZ;

ALTER TABLE public.store_integrations
  ADD COLUMN IF NOT EXISTS has_credentials BOOLEAN NOT NULL GENERATED ALWAYS AS (
    COALESCE(api_key_encrypted, '') <> '' OR oauth_access_token_encrypted IS NOT NULL
  ) STORED;

ALTER TABLE public.store_integrations
  DROP CONSTRAINT IF EXISTS store_integrations_one_credential;
ALTER TABLE public.store_integrations
  ADD CONSTRAINT store_integrations_one_credential
  CHECK (COALESCE(api_key_encrypted, '') = '' OR oauth_access_token_encrypted IS NULL);

-- Who we are to ShipStation. Registered on first use, once per redirect address, so localhost and
-- production are separate clients. Public clients: there is no secret.
CREATE TABLE IF NOT EXISTS public.shipstation_oauth_clients (
  issuer        TEXT NOT NULL,
  redirect_uri  TEXT NOT NULL,
  client_id     TEXT NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, redirect_uri)
);

-- Sign-ins that have left for ShipStation and not come back. Each is used once, by the person who
-- started it, for the store they started it for.
CREATE TABLE IF NOT EXISTS public.shipstation_oauth_attempts (
  state_hash    TEXT PRIMARY KEY,
  store_id      UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id     TEXT NOT NULL,
  -- PKCE. Worthless without the code, which only ever reaches our callback.
  code_verifier TEXT NOT NULL,
  return_to     TEXT NOT NULL CHECK (return_to IN ('admin', 'onboarding')),
  expires_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shipstation_oauth_attempts_expires
  ON public.shipstation_oauth_attempts (expires_at);

COMMIT;
