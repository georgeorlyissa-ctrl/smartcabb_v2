-- ============================================================
-- Bootstrap staging — tables de base créées historiquement en prod
-- À exécuter dans le SQL Editor du projet STAGING avant `supabase db push`.
-- Idempotent : ne supprime rien.
-- ============================================================

-- 1. Table KV store utilisée par l'Edge Function (service_role)
CREATE TABLE IF NOT EXISTS public.kv_store_2eb02e52 (
  key TEXT NOT NULL PRIMARY KEY,
  value JSONB NOT NULL
);

-- RLS sans policy : anon/authenticated ne peuvent rien lire ni écrire.
-- L'Edge Function utilise service_role, qui contourne RLS.
ALTER TABLE public.kv_store_2eb02e52 ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.kv_store_2eb02e52 TO service_role;

-- 2. Table profils référencée par les policies RLS de 20261012
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'passenger',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO service_role;
