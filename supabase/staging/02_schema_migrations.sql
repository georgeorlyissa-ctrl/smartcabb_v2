-- ============================================================
-- Staging — schéma consolidé (copie des migrations)
-- À exécuter APRÈS 00_bootstrap_core.sql dans le SQL Editor.
-- Le cron de 20260611000000_setup_scheduled_rides.sql est volontairement omis
-- (il pointe vers la production avec un secret placeholder).
-- Source : supabase/migrations/*.sql (hors baselines et cron).
-- ============================================================

-- >>> 20260611000000_setup_scheduled_rides.sql (table + index, sans cron)
-- Migration: Créer la table scheduled_rides et le cron de traitement
-- Date: 2026-06-11

-- ============================================
-- 1. TABLE scheduled_rides
-- ============================================
CREATE TABLE IF NOT EXISTS scheduled_rides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  pickup_address TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION NOT NULL,
  pickup_lng DOUBLE PRECISION NOT NULL,
  dropoff_address TEXT NOT NULL,
  dropoff_lat DOUBLE PRECISION NOT NULL,
  dropoff_lng DOUBLE PRECISION NOT NULL,
  scheduled_date DATE NOT NULL,
  scheduled_time TIME NOT NULL,
  category TEXT NOT NULL DEFAULT 'smart_standard',
  estimated_price DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'scheduled',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- >>> 20260811000000_fix_scheduled_rides_category_check.sql
-- Migration: Corriger la contrainte category de scheduled_rides
-- Date: 2026-08-11
-- La contrainte ne permettait que smart_standard/smart_confort/smart_plus
-- (créée avant la scission clim et avant smart_business) → erreur 23514
-- à la réservation d'une course Business.

ALTER TABLE public.scheduled_rides DROP CONSTRAINT IF EXISTS scheduled_rides_category_check;
ALTER TABLE public.scheduled_rides ADD CONSTRAINT scheduled_rides_category_check
  CHECK (category = ANY (ARRAY[
    'smart_standard',
    'smart_standard_clim',
    'smart_standard_no_clim',
    'smart_confort',
    'smart_plus',
    'smart_business'
  ]));


-- >>> 20261010000000_scheduled_rides_driver_assignment.sql
-- Migration: Attribution manuelle des réservations aux conducteurs
-- Ajoute le conducteur attribué + son statut d'acceptation sur scheduled_rides
-- Date: 2026-10-10

ALTER TABLE scheduled_rides
  ADD COLUMN IF NOT EXISTS driver_id UUID,
  ADD COLUMN IF NOT EXISTS driver_status TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;

-- driver_status: 'none' (non attribuée) | 'proposed' (proposée, en attente du conducteur)
--                | 'accepted' (conducteur OK) | 'declined' (conducteur indisponible)

CREATE INDEX IF NOT EXISTS idx_scheduled_rides_driver
  ON scheduled_rides(driver_id, scheduled_date);


-- >>> 20261011000000_scheduled_rides_driver_name.sql
-- Migration: colonne driver_name manquante (attribution manuelle des réservations)
-- Date: 2026-10-11

ALTER TABLE scheduled_rides
  ADD COLUMN IF NOT EXISTS driver_name TEXT;


-- >>> 20261011000001_scheduled_rides_presence.sql
-- Migration: présence conducteur + rappel avant course (attribution manuelle)
-- Date: 2026-10-11

ALTER TABLE scheduled_rides
  ADD COLUMN IF NOT EXISTS presence_confirmed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS presence_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;


-- >>> 20261011000002_scheduled_rides_deposit.sql
-- Migration: suivi de l'acompte 50% (preuve d'encaissement admin)
-- Date: 2026-10-11

ALTER TABLE scheduled_rides
  ADD COLUMN IF NOT EXISTS deposit_received BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deposit_method TEXT,
  ADD COLUMN IF NOT EXISTS deposit_received_at TIMESTAMPTZ;

-- Rétro-compatibilité : les réservations déjà 'confirmed' avaient un acompte encaissé
UPDATE scheduled_rides
  SET deposit_received = true,
      deposit_received_at = COALESCE(created_at, NOW())
  WHERE status = 'confirmed' AND deposit_received = false;


-- >>> 20261012000000_add_rls_policies.sql
-- Migration: Ajout des policies Row Level Security (RLS)
-- Date: 2026-10-12
-- But: Sécuriser l'accès aux données utilisateur (pas tout le monde peut tout lire)

-- -----------------------------------------------------
-- 1. Profiles table : les users ne voient que leur propre profil
-- -----------------------------------------------------

-- Activer RLS sur la table profiles si ce n'est pas déjà fait
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- Policy : Users can read their own profile
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Users can read own profile" ON profiles;
CREATE POLICY "Users can read own profile" ON profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

-- Policy : Users can update their own profile
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
CREATE POLICY "Users can update own profile" ON profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id);

-- Policy : Service role (admin backend) peut tout faire
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Admins can do anything via service role" ON profiles;
CREATE POLICY "Admins can do anything via service role" ON profiles
  USING (false) -- Never triggered when using service-role key
  WITH CHECK (false);

-- -----------------------------------------------------
-- 2. Scheduled_rides table : isolation par user_id
-- -----------------------------------------------------

-- Activer RLS sur la table scheduled_rides si ce n'est pas déjà fait
ALTER TABLE scheduled_rides ENABLE ROW LEVEL SECURITY;

-- Policy : Users can read their own rides
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Users can read own rides" ON scheduled_rides;
CREATE POLICY "Users can read own rides" ON scheduled_rides
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Policy : Users can insert their own rides
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Users can insert own rides" ON scheduled_rides;
CREATE POLICY "Users can insert own rides" ON scheduled_rides
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Policy : Users can update their own rides
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Users can update own rides" ON scheduled_rides;
CREATE POLICY "Users can update own rides" ON scheduled_rides
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id);

-- Policy : Drivers can read rides assigned to them
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Drivers can read assigned rides" ON scheduled_rides;
CREATE POLICY "Drivers can read assigned rides" ON scheduled_rides
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid() AND profiles.role = 'driver'
    )
    AND (
      driver_id = auth.uid()
      OR user_id = auth.uid()
    )
  );

-- Policy : Admin full access via service role (handled separately)
-- Si la policy existe déjà, on la supprime avant de la recréer
DROP POLICY IF EXISTS "Admins can do anything via service role" ON scheduled_rides;
CREATE POLICY "Admins can do anything via service role" ON scheduled_rides
  USING (false)
  WITH CHECK (false);

-- -----------------------------------------------------
-- 3. KV store : minimal security (optional)
-- -----------------------------------------------------

-- Note: La table kv_store_2eb02e52 est utilisée pour les données de configuration
-- Elle contient des clés-valeurs globales. Si nécessaire, ajouter des policies :
-- ALTER TABLE kv_store_2eb02e52 ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY "Everyone can read kv store" ON kv_store_2eb02e52
--   FOR SELECT TO authenticated USING (true);
-- CREATE POLICY "Admins can update kv store" ON kv_store_2eb02e52
--   FOR UPDATE TO authenticated USING (
--     EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
--   );

-- -----------------------------------------------------
-- GRANTs pour l'API de données Supabase (requis à partir du 30/10/2026)
-- -----------------------------------------------------

-- Table profiles : accès public et authentifié
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO service_role;

-- Table scheduled_rides : accès public et authentifié
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_rides TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_rides TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_rides TO service_role;

-- -----------------------------------------------------
-- Résumé des règles appliquées :
-- - Tout utilisateur authentifié isole ses données via auth.uid() = user_id
-- - Les conducteurs peuvent voir leurs courses assignées
-- - Le backend utilise la clé service-role qui contourne RLS (à garder pour les opérations admin)
-- - Pas de policy "public" = personne anonyme ne peut rien lire/écrire sans token

-- >>> 20261108000000_emergency_alerts.sql
-- ============================================================================
-- SOS / URGENCES — Table de persistance des alertes
-- ============================================================================
-- Objectif : tracer chaque alerte SOS déclenchée depuis l'application
-- (passager ou conducteur), avec la position réelle, le contexte de course et
-- le cycle de vie de l'alerte (active → acquittée → résolue / annulée).
--
-- Les écritures passent par l'Edge Function (service role). Les politiques RLS
-- ci-dessous encadrent les lectures directes éventuelles (temps réel admin).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.emergency_alerts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           text NOT NULL,
  role              text NOT NULL DEFAULT 'passenger'
                      CHECK (role IN ('passenger', 'driver')),
  user_name         text,
  user_phone        text,
  ride_id           text,
  type              text NOT NULL DEFAULT 'security'
                      CHECK (type IN ('medical', 'security', 'accident', 'harassment')),
  status            text NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'acknowledged', 'resolved', 'cancelled', 'false_alarm')),
  lat               double precision,
  lng               double precision,
  accuracy          double precision,
  address           text,
  note              text,
  vehicle_info      text,
  counterpart_name  text,
  counterpart_phone text,
  metadata          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  ack_by            uuid,
  ack_at            timestamptz,
  resolved_by       uuid,
  resolved_at       timestamptz,
  resolution_note   text
);

CREATE INDEX IF NOT EXISTS emergency_alerts_status_created_idx
  ON public.emergency_alerts (status, created_at DESC);

CREATE INDEX IF NOT EXISTS emergency_alerts_user_created_idx
  ON public.emergency_alerts (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS emergency_alerts_ride_idx
  ON public.emergency_alerts (ride_id);

ALTER TABLE public.emergency_alerts ENABLE ROW LEVEL SECURITY;

-- L'utilisateur peut relire ses propres alertes.
DROP POLICY IF EXISTS "emergency_alerts_select_own" ON public.emergency_alerts;
CREATE POLICY "emergency_alerts_select_own"
  ON public.emergency_alerts
  FOR SELECT
  TO authenticated
  USING (auth.uid()::text = user_id);

-- Les administrateurs peuvent tout consulter (rôle dans user_metadata ou app_metadata).
DROP POLICY IF EXISTS "emergency_alerts_select_admin" ON public.emergency_alerts;
CREATE POLICY "emergency_alerts_select_admin"
  ON public.emergency_alerts
  FOR SELECT
  TO authenticated
  USING (
    (auth.jwt() -> 'user_metadata' ->> 'role') = 'admin'
    OR (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );

-- Aucune politique INSERT/UPDATE/DELETE : seules les Edge Functions
-- (service role, qui contourne RLS) écrivent dans cette table.

-- Temps réel pour les écrans d'administration (ignore silencieusement si la
-- table est déjà publiée).
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.emergency_alerts;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

COMMENT ON TABLE public.emergency_alerts IS
  'Alertes SOS SmartCabb — écriture via Edge Function uniquement, lecture RLS (propriétaire ou admin).';


-- >>> 20261109000000_cleanup_sos_test_rows.sql
-- ============================================================================
-- Nettoyage des alertes SOS de test (vérification de la mise en production)
-- ============================================================================
-- Supprime uniquement les alertes créées par les tests techniques, identifiées
-- par `metadata.source = 'agent-test'`. Aucune donnée utilisateur réelle n'est
-- concernée. La migration est idempotente.
-- ============================================================================

DELETE FROM public.emergency_alerts
WHERE metadata ->> 'source' = 'agent-test'
   OR user_id LIKE 'sos-test-%';


-- >>> 20261109000001_cleanup_sos_test_rows.sql
-- ============================================================================
-- Nettoyage SOS — seconde passe
-- ============================================================================
-- Une vérification manuelle post-déploiement a recréé une alerte technique avec
-- `user_id = 'sos-test-…'`. Ce nettoyage supprime toutes les alertes de test.
-- Idempotent : ne touche aucune alerte utilisateur réelle.
-- ============================================================================

DELETE FROM public.emergency_alerts
WHERE metadata ->> 'source' = 'agent-test'
   OR user_id LIKE 'sos-test-%';


