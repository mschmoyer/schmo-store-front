-- 057 — the iPhone app: signing in, and order alerts
--
-- A phone's session is an ordinary `auth_sessions` row, so /admin/security lists and ends it like any
-- other. Everything below hangs off that row or the user, and goes when they do.

BEGIN;

-- A sign-in handed from the browser sheet to the app. Used once, within a minute.
CREATE TABLE IF NOT EXISTS public.mobile_auth_codes (
  code_hash      TEXT PRIMARY KEY,
  user_id        UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- PKCE: the app holds the verifier, so a code caught by another app is worthless.
  code_challenge TEXT NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_codes_expires ON public.mobile_auth_codes (expires_at);

-- A phone that wants alerts. The session is NOT NULL and cascades: signing out, or ending the session
-- from the web, has to stop order details reaching that phone.
CREATE TABLE IF NOT EXISTS public.push_devices (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_id  UUID NOT NULL REFERENCES public.auth_sessions(id) ON DELETE CASCADE,
  token       TEXT NOT NULL UNIQUE,
  -- Apple runs two services. A token from an Xcode build works only on the sandbox one.
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_devices_user ON public.push_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_push_devices_session ON public.push_devices (session_id);

CREATE TABLE IF NOT EXISTS public.push_preferences (
  user_id        UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  order_problems BOOLEAN NOT NULL DEFAULT TRUE,
  show_details   BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Records what is off, not what is on, so a new store has alerts without anyone remembering to add it.
CREATE TABLE IF NOT EXISTS public.push_muted_stores (
  user_id  UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, store_id)
);

-- One row per alert per phone, so retrying after one phone failed does not buzz the others again.
CREATE TABLE IF NOT EXISTS public.push_deliveries (
  order_id  UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('new_order', 'not_sent')),
  device_id UUID NOT NULL REFERENCES public.push_devices(id) ON DELETE CASCADE,
  store_id  UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  sent_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, kind, device_id)
);

CREATE INDEX IF NOT EXISTS idx_push_deliveries_device ON public.push_deliveries (device_id);

COMMIT;
