-- 0171_reset_meal_walk_urgent.sql
-- HUMAN-APPLIED (data only). PR #1008. NOT applied to any live database by the PR.
--
-- WHY. From #1008 the per-reminder "time-sensitive" switch reaches the phone: a reminder marked urgent
-- breaks through Do Not Disturb / Focus (iOS time-sensitive, Android "urgent_reminders" channel). The
-- switch used to default to ON for meals and walks, so almost every existing meal/walk reminder is
-- "urgent" without the owner ever choosing it. Left as is, those would start ringing through DND after
-- the update. Decision (Tats, 2026-12-06): reset existing meal and walk reminders to NOT urgent once;
-- owners who want one to break through turn it back on.
--
-- WHAT. For feeding and walk routines only: routines.time_sensitive -> false, and every item's
-- "timeSensitive" key inside feeding_schedule / walk_schedule -> false. Medication, vet, vaccine,
-- preventive/medical care, wellness and photo checks are NOT touched. Soft-deleted rows are left alone.
-- Nothing else on the row changes except updated_at.
--
-- SAFE TO RE-RUN. The WHERE only matches rows that still carry a true flag; a second run updates 0 rows.
-- REVERSIBLE. Every touched row was true before (the WHERE guarantees it); the list of ids is printed by
-- the NOTICE below, so a rollback is `update routines set time_sensitive = true ... where id in (...)`.
-- Schema impact: none (no tables, columns, functions, grants or policies).
-- RUN AS a role that bypasses RLS (the Supabase SQL editor's `postgres`): routines is FORCE RLS.
-- Verify: supabase/verify_0171.sql (every row PASS).

do $reset$
declare
  v_ids integer[];
begin
  with targets as (
    select r.id
    from routines r
    where r.routine_type in ('feeding', 'walk')
      and r.deleted_at is null
      and (
        r.time_sensitive is true
        or jsonb_path_exists(coalesce(r.feeding_schedule, '[]'::jsonb), '$[*] ? (@.timeSensitive == true)')
        or jsonb_path_exists(coalesce(r.walk_schedule, '[]'::jsonb), '$[*] ? (@.timeSensitive == true)')
      )
  ),
  updated as (
    update routines r
    set time_sensitive = false,
        feeding_schedule = case
          when jsonb_typeof(r.feeding_schedule) = 'array' then (
            select coalesce(jsonb_agg(
                     case when jsonb_typeof(item) = 'object' and item ? 'timeSensitive'
                          then jsonb_set(item, '{timeSensitive}', 'false'::jsonb)
                          else item end
                     order by ord), '[]'::jsonb)
            from jsonb_array_elements(r.feeding_schedule) with ordinality as e(item, ord))
          else r.feeding_schedule end,
        walk_schedule = case
          when jsonb_typeof(r.walk_schedule) = 'array' then (
            select coalesce(jsonb_agg(
                     case when jsonb_typeof(item) = 'object' and item ? 'timeSensitive'
                          then jsonb_set(item, '{timeSensitive}', 'false'::jsonb)
                          else item end
                     order by ord), '[]'::jsonb)
            from jsonb_array_elements(r.walk_schedule) with ordinality as e(item, ord))
          else r.walk_schedule end,
        updated_at = now()
    from targets t
    where r.id = t.id
    returning r.id
  )
  select array_agg(id order by id) into v_ids from updated;

  raise notice '0171: reset % meal/walk routine(s) to not urgent: %', coalesce(array_length(v_ids, 1), 0), v_ids;
end
$reset$;
