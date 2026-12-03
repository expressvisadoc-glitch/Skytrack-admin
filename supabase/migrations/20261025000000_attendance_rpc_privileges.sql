-- Migration: 20261025000000_attendance_rpc_privileges.sql
-- Description: Only the SkyTrack Edge Function (service role) may run the attendance state machine.
--   Without this, a signed-in employee could call /rest/v1/rpc/start_work (or end_work, start_break,
--   resume_work) directly with their own JWT and change attendance outside the app's rules.
--   This is the privilege part of the office geofence migration on the production branch; this branch
--   has no geofence, so only the lock-down is kept. The functions themselves are unchanged.

DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY['start_work', 'end_work', 'start_break', 'resume_work'] LOOP
    IF to_regprocedure(format('public.%s(uuid)', fn)) IS NULL THEN
      RAISE EXCEPTION 'Expected attendance function public.%(uuid) is missing; stopping without changes.', fn;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  fn regprocedure;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.start_work(uuid)'::regprocedure,
    'public.end_work(uuid)'::regprocedure,
    'public.start_break(uuid)'::regprocedure,
    'public.resume_work(uuid)'::regprocedure
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;
