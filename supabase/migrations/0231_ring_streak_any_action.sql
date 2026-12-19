-- 0231_ring_streak_any_action.sql
-- Broadens the per-pet streak (E2) so it keeps its flame for ANY app action that day, not only a fully
-- closed ring (Tats, 2026-12-19): walk/moment/care already cover logging + posting; this adds a 4th
-- signal — the owner liked or commented on a post that day — to the SAME shared derivation function the
-- ring already calls, so the route can decide "any action" from data it already fetched in one round
-- trip (no new query on the hot GET /api/pets/[id]/care-ring path — see
-- test/integration/care-ring-round-trips.integration.test.ts, which pins its flight budget).
--
-- WHAT. Same signature, guard (app_owns_pet / app_user_has_pet_access, 0137) and SECURITY DEFINER +
-- pinned search_path as the current body (0119/0137); adds one output column, engaged_done, derived
-- from the PET'S OWNER's own post_paws/post_barks rows for that owner-tz day (those tables have no
-- pet_id, so this is owner-scoped, like care_done's health-log checks). The three existing columns are
-- byte-for-byte unchanged. Postgres cannot CREATE OR REPLACE a function whose return type changes, so
-- this DROPs then CREATEs — hence it restates the owner-guard, SECURITY DEFINER and the revoke/grant
-- pair exactly, rather than only adding a column.
--
-- The RING itself (walk_done/moment_done/care_done, ring_closed, the 3-segment visual) is untouched —
-- only what triggers app_advance_care_streak in the route changes, from "ring_closed" to "any one of
-- walk/moment/care/engaged". Pack streaks (0097) and the household streak (0105) still require the full
-- ring close, unchanged (not asked for; they're a "we BOTH/ALL did it" mechanic, not a solo one).
--
-- Idempotent (drop-if-exists + create). HAND-APPLIED after merge (restates grants) — verify with
-- supabase/verify_0231.sql (every row PASS).

drop function if exists app_pet_ring_segments(integer, text, date);

create function app_pet_ring_segments(p_pet integer, p_tz text, p_day date)
returns table (walk_done boolean, moment_done boolean, care_done boolean, engaged_done boolean)
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    exists (
      select 1 from health_walk_logs w
      where w.pet_id = p_pet and (w.start_time at time zone p_tz)::date = p_day
    ) as walk_done,
    exists (
      select 1 from posts po
      where po.pet_id = p_pet and po.is_daily_update = true and po.post_date = p_day
    ) as moment_done,
    (
      exists (select 1 from health_food_logs f
        where f.pet_id = p_pet and (f.logged_at at time zone p_tz)::date = p_day)
      or exists (select 1 from health_medical_care_logs m
        where m.pet_id = p_pet and (m.given_at at time zone p_tz)::date = p_day)
      or exists (select 1 from health_wellness_logs wl
        where wl.pet_id = p_pet and (wl.logged_at at time zone p_tz)::date = p_day)
      or exists (select 1 from health_photo_checks pc
        where pc.pet_id = p_pet and (pc.created_at at time zone p_tz)::date = p_day)
      or exists (select 1 from health_general_checks gc
        where gc.pet_id = p_pet and (gc.logged_at at time zone p_tz)::date = p_day
          and (
            gc.eyes_status is not null or gc.ears_status is not null
            or gc.teeth_status is not null or gc.skin_fur_status is not null
            or gc.paws_status is not null or gc.face_status is not null
            or gc.mood is not null or gc.energy is not null
            or (gc.notes is not null and gc.notes <> '')
          ))
    ) as care_done,
    (
      exists (select 1 from post_paws pw
        join pets p on p.id = p_pet
        where pw.user_id = p.owner_user_id and (pw.created_at at time zone p_tz)::date = p_day)
      or exists (select 1 from post_barks pb
        join pets p on p.id = p_pet
        where pb.user_id = p.owner_user_id and (pb.created_at at time zone p_tz)::date = p_day)
    ) as engaged_done
  where app_owns_pet(p_pet) or app_user_has_pet_access(p_pet);
$$;

revoke execute on function app_pet_ring_segments(integer, text, date) from public;
do $$
declare r text;
begin
  -- REVOKE ... FROM a role that does not exist is a hard error; the integration harness has no anon/authenticated.
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_pet_ring_segments(integer, text, date) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_pet_ring_segments(integer, text, date) to pawpi_app;
