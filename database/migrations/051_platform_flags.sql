-- 051 — switches an operator turns on and off for the whole platform
--
-- What each key means, and what it is called, is in `src/lib/platform/flags.ts`. No row means off, so a
-- feature that ships behind a switch is off everywhere until someone decides otherwise.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_flags (
  key        TEXT PRIMARY KEY,
  enabled    BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);

COMMIT;
