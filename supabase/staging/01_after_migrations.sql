-- ============================================================
-- Nettoyage après migrations sur STAGING
-- La migration 20260611000000_setup_scheduled_rides.sql contient
-- un cron qui pointe vers la production et un secret placeholder.
-- On supprime tout cron qui référence la production ou le job de test.
-- ============================================================

DO $$
DECLARE
  job record;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron absent : rien à nettoyer.';
    RETURN;
  END IF;

  FOR job IN SELECT jobid, jobname, command FROM cron.job LOOP
    IF job.command ILIKE '%zaerjqchzqmcxqblkfkg%' THEN
      PERFORM cron.unschedule(job.jobid);
      RAISE NOTICE 'Cron supprimé (référence production) : %', job.jobname;
    ELSIF job.jobname = 'process-scheduled-rides' THEN
      PERFORM cron.unschedule(job.jobid);
      RAISE NOTICE 'Cron supprimé (job de la migration) : %', job.jobname;
    END IF;
  END LOOP;
END $$;

-- Vérification : ne doit renvoyer aucune ligne vers la production.
SELECT jobid, jobname, schedule, command
FROM cron.job
WHERE command ILIKE '%zaerjqchzqmcxqblkfkg%';
