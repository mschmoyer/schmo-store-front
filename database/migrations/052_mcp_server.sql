-- 052 — run a store from Claude or ChatGPT (docs/plans/mcp-server.md)
--
-- The camelCase tables belong to Better Auth's OAuth plugins, in the shape they generate, so an upgrade can
-- be compared column for column. Ours are snake_case below them.

BEGIN;
-- Give up and fail the deploy, which can be run again, rather than queue every order behind a slow query.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.jwks (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  "publicKey" text NOT NULL,
  "privateKey" text NOT NULL,
  "createdAt" timestamp with time zone NOT NULL,
  "expiresAt" timestamp with time zone,
  alg text,
  crv text,
  CONSTRAINT jwks_pkey PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."oauthResource" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  identifier text NOT NULL,
  name text NOT NULL,
  "accessTokenTtl" integer,
  "refreshTokenTtl" integer,
  "signingAlgorithm" text,
  "signingKeyId" text,
  "allowedScopes" jsonb,
  "customClaims" jsonb,
  "dpopBoundAccessTokensRequired" boolean,
  disabled boolean,
  "createdAt" timestamp with time zone,
  "updatedAt" timestamp with time zone,
  "policyVersion" integer,
  metadata jsonb,
  CONSTRAINT "oauthResource_identifier_key" UNIQUE (identifier),
  CONSTRAINT "oauthResource_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."oauthClient" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  "clientId" text NOT NULL,
  "clientSecret" text,
  "clientDiscoveryId" text,
  disabled boolean,
  "skipConsent" boolean,
  "enableEndSession" boolean,
  "subjectType" text,
  scopes jsonb,
  "clientCredentialsScopes" jsonb,
  "userId" uuid,
  "createdAt" timestamp with time zone,
  "updatedAt" timestamp with time zone,
  name text,
  uri text,
  icon text,
  contacts jsonb,
  tos text,
  policy text,
  "softwareId" text,
  "softwareVersion" text,
  "softwareStatement" text,
  "redirectUris" jsonb NOT NULL,
  "postLogoutRedirectUris" jsonb,
  "backchannelLogoutUri" text,
  "backchannelLogoutSessionRequired" boolean,
  "tokenEndpointAuthMethod" text,
  "applicationType" text,
  jwks text,
  "jwksUri" text,
  "grantTypes" jsonb,
  "responseTypes" jsonb,
  "requirePKCE" boolean,
  "dpopBoundAccessTokens" boolean,
  "referenceId" text,
  metadata jsonb,
  CONSTRAINT "oauthClient_clientId_key" UNIQUE ("clientId"),
  CONSTRAINT "oauthClient_pkey" PRIMARY KEY (id),
  CONSTRAINT "oauthClient_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public."oauthClientResource" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  "clientId" text NOT NULL,
  "resourceId" text NOT NULL,
  metadata jsonb,
  "createdAt" timestamp with time zone,
  CONSTRAINT "oauthClientResource_pkey" PRIMARY KEY (id),
  CONSTRAINT "oauthClientResource_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES public."oauthClient"("clientId") ON DELETE CASCADE,
  CONSTRAINT "oauthClientResource_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES public."oauthResource"(identifier) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public."oauthClientAssertion" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  "expiresAt" timestamp with time zone NOT NULL,
  CONSTRAINT "oauthClientAssertion_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."oauthConsent" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  "clientId" text NOT NULL,
  "userId" uuid,
  "referenceId" text,
  resources jsonb,
  "requestedUserInfoClaims" jsonb,
  scopes jsonb NOT NULL,
  "createdAt" timestamp with time zone NOT NULL,
  "updatedAt" timestamp with time zone NOT NULL,
  CONSTRAINT "oauthConsent_pkey" PRIMARY KEY (id),
  CONSTRAINT "oauthConsent_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES public."oauthClient"("clientId") ON DELETE CASCADE,
  CONSTRAINT "oauthConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public."oauthRefreshToken" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  token text NOT NULL,
  "clientId" text NOT NULL,
  "sessionId" uuid,
  "userId" uuid NOT NULL,
  "referenceId" text,
  "authorizationCodeId" text,
  resources jsonb,
  "requestedUserInfoClaims" jsonb,
  "expiresAt" timestamp with time zone NOT NULL,
  "createdAt" timestamp with time zone NOT NULL,
  revoked timestamp with time zone,
  "rotatedAt" timestamp with time zone,
  "rotationReplayResponse" text,
  "rotationReplayExpiresAt" timestamp with time zone,
  "authTime" timestamp with time zone,
  confirmation jsonb,
  scopes jsonb NOT NULL,
  CONSTRAINT "oauthRefreshToken_pkey" PRIMARY KEY (id),
  CONSTRAINT "oauthRefreshToken_token_key" UNIQUE (token),
  CONSTRAINT "oauthRefreshToken_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES public."oauthClient"("clientId") ON DELETE CASCADE,
  CONSTRAINT "oauthRefreshToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public.auth_sessions(id) ON DELETE SET NULL,
  CONSTRAINT "oauthRefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public."oauthAccessToken" (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  token text NOT NULL,
  "clientId" text NOT NULL,
  "sessionId" uuid,
  "userId" uuid,
  "referenceId" text,
  "authorizationCodeId" text,
  resources jsonb,
  "requestedUserInfoClaims" jsonb,
  "refreshId" uuid,
  "expiresAt" timestamp with time zone NOT NULL,
  "createdAt" timestamp with time zone NOT NULL,
  revoked timestamp with time zone,
  confirmation jsonb,
  scopes jsonb NOT NULL,
  CONSTRAINT "oauthAccessToken_pkey" PRIMARY KEY (id),
  CONSTRAINT "oauthAccessToken_token_key" UNIQUE (token),
  CONSTRAINT "oauthAccessToken_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES public."oauthClient"("clientId") ON DELETE CASCADE,
  CONSTRAINT "oauthAccessToken_refreshId_fkey" FOREIGN KEY ("refreshId") REFERENCES public."oauthRefreshToken"(id) ON DELETE CASCADE,
  CONSTRAINT "oauthAccessToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public.auth_sessions(id) ON DELETE SET NULL,
  CONSTRAINT "oauthAccessToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "oauthAccessToken_authorizationCodeId_idx" ON public."oauthAccessToken" ("authorizationCodeId");
CREATE INDEX IF NOT EXISTS "oauthAccessToken_clientId_idx" ON public."oauthAccessToken" ("clientId");
CREATE INDEX IF NOT EXISTS "oauthAccessToken_refreshId_idx" ON public."oauthAccessToken" ("refreshId");
CREATE INDEX IF NOT EXISTS "oauthAccessToken_sessionId_idx" ON public."oauthAccessToken" ("sessionId");
CREATE INDEX IF NOT EXISTS "oauthAccessToken_userId_idx" ON public."oauthAccessToken" ("userId");
CREATE INDEX IF NOT EXISTS "oauthClientResource_clientId_idx" ON public."oauthClientResource" ("clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "oauthClientResource_clientId_resourceId_uidx" ON public."oauthClientResource" ("clientId", "resourceId");
CREATE INDEX IF NOT EXISTS "oauthClientResource_resourceId_idx" ON public."oauthClientResource" ("resourceId");
CREATE INDEX IF NOT EXISTS "oauthClient_userId_idx" ON public."oauthClient" ("userId");
CREATE INDEX IF NOT EXISTS "oauthConsent_clientId_idx" ON public."oauthConsent" ("clientId");
CREATE INDEX IF NOT EXISTS "oauthConsent_userId_idx" ON public."oauthConsent" ("userId");
CREATE INDEX IF NOT EXISTS "oauthRefreshToken_authorizationCodeId_idx" ON public."oauthRefreshToken" ("authorizationCodeId");
CREATE INDEX IF NOT EXISTS "oauthRefreshToken_clientId_idx" ON public."oauthRefreshToken" ("clientId");
CREATE INDEX IF NOT EXISTS "oauthRefreshToken_sessionId_idx" ON public."oauthRefreshToken" ("sessionId");
CREATE INDEX IF NOT EXISTS "oauthRefreshToken_userId_idx" ON public."oauthRefreshToken" ("userId");

-- One app a merchant let in. A reconnect reuses the row, so `connected_at` also ends every older token.
CREATE TABLE IF NOT EXISTS public.mcp_connections (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id    TEXT NOT NULL,
  -- What the app calls itself. Its own claim, shown in quotes.
  client_name  TEXT NOT NULL,
  scopes       TEXT[] NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  UNIQUE (user_id, client_id)
);

-- The stores ticked when it was let in. A store opened later is not added by itself.
CREATE TABLE IF NOT EXISTS public.mcp_connection_stores (
  connection_id UUID NOT NULL REFERENCES public.mcp_connections(id) ON DELETE CASCADE,
  store_id      UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  PRIMARY KEY (connection_id, store_id)
);
CREATE INDEX IF NOT EXISTS idx_mcp_connection_stores_store ON public.mcp_connection_stores (store_id);

-- What each app did. Never the arguments or the answer: both can hold shoppers' details.
CREATE TABLE IF NOT EXISTS public.mcp_tool_calls (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES public.mcp_connections(id) ON DELETE CASCADE,
  store_id      UUID REFERENCES public.stores(id) ON DELETE CASCADE,
  tool          TEXT NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('ok', 'refused', 'error')),
  -- The order or product a change made, so "what did it do?" has an answer.
  record_type   TEXT,
  record_id     UUID,
  duration_ms   INTEGER NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mcp_tool_calls_connection ON public.mcp_tool_calls (connection_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_tool_calls_created ON public.mcp_tool_calls (created_at);

-- Orders entered by hand: paid somewhere else, and held until a person releases them.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS source       TEXT NOT NULL DEFAULT 'checkout',
  ADD COLUMN IF NOT EXISTS created_via  TEXT,
  ADD COLUMN IF NOT EXISTS created_by   UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_source_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_source_check CHECK (source IN ('checkout', 'manual'));

-- A priced order waiting for a yes. `order_id` is what makes a retry return the first order, not a second.
CREATE TABLE IF NOT EXISTS public.manual_order_quotes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id      UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- Null when it was priced in the admin.
  connection_id UUID REFERENCES public.mcp_connections(id) ON DELETE CASCADE,
  priced        JSONB NOT NULL,
  order_id      UUID UNIQUE REFERENCES public.orders(id) ON DELETE SET NULL,
  spent_at      TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_manual_order_quotes_expires ON public.manual_order_quotes (expires_at);

-- Orders after this are new. Null until someone first marks them, which means every order is.
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS orders_reviewed_at TIMESTAMP;

COMMIT;
