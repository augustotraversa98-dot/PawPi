-- 0183_provider_open_slot_search.sql
-- Applied through the approval-gated DB migration workflow (db-migrate.yml). Verify: supabase/verify_0183.sql (every row PASS).
--
-- WHY. Tats: business search should answer "vets with appointments free next Saturday near me". That
-- needs, for MANY providers at once, the time ranges that are already taken. Two gaps today:
--   • app_provider_busy_windows (0064/0174) is one provider per call → N calls per search.
--   • PawPi's own bookings live in vet_appointments, whose RLS (0023) lets a pet owner see only THEIR
--     bookings. So when an owner browses, another owner's booking is invisible and that slot reads
--     as "free". The search, the slot picker and the book check must subtract every live booking, not
--     just the viewer's.
--
-- WHAT. One additive, read-only DEFINER function:
--   app_providers_busy_windows(provider_ids[], from, to) → (provider_id, starts_at, ends_at, staff_user_id, source)
--   = imported calendar busy (0064) + the business's own calendar entries (0174) + live PawPi
--     bookings (vet_appointments requested|confirmed with a start_at), for PUBLISHED providers only.
--   It exposes ONLY time ranges (+ which business staff member a booking is with, and whether a range is a
--   'booking' or a 'calendar' block, so a per-staff slot picker can apply them): no client, pet, owner,
--   service or note columns. Owners see a taken slot as taken, never who took it. Same privacy level as
--   app_provider_busy_windows, which the public slot picker already calls.
--   Capped to 200 providers per call (the route asks for at most 80).
--
-- The app degrades cleanly before this is applied (undefined_function → per-provider fallback), so
-- code and SQL can ship in either order.
--
-- ROLLBACK. drop function if exists app_providers_busy_windows(integer[], timestamptz, timestamptz);
-- RUN AS postgres.

create or replace function app_providers_busy_windows(
  p_provider_ids integer[],
  p_from timestamptz,
  p_to timestamptz
)
returns table (provider_id integer, starts_at timestamptz, ends_at timestamptz, staff_user_id integer, source text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ids as (
    select p.id
    from providers p
    where p.id = any (p_provider_ids[1:200])
      and p.status = 'published'
  )
  select b.provider_id, b.starts_at, b.ends_at, null::integer, 'calendar'::text
  from provider_calendar_busy b
  join provider_calendar_feeds f on f.id = b.feed_id
  where b.provider_id in (select id from ids)
    and f.active = true and f.deleted_at is null
    and b.ends_at > p_from
    and b.starts_at < p_to
  union all
  select e.provider_id, e.starts_at, e.ends_at, null::integer, 'calendar'::text
  from provider_calendar_entries e
  where e.provider_id in (select id from ids)
    and e.deleted_at is null
    and e.ends_at > p_from
    and e.starts_at < p_to
  union all
  select a.provider_id, a.start_at, coalesce(a.end_at, a.start_at + interval '1 minute'), a.staff_user_id, 'booking'::text
  from vet_appointments a
  where a.provider_id in (select id from ids)
    and a.deleted_at is null
    and a.booking_status = any (array['requested', 'confirmed'])
    and a.start_at is not null
    and coalesce(a.end_at, a.start_at + interval '1 minute') > p_from
    and a.start_at < p_to
$$;

revoke execute on function app_providers_busy_windows(integer[], timestamptz, timestamptz) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_providers_busy_windows(integer[], timestamptz, timestamptz) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_providers_busy_windows(integer[], timestamptz, timestamptz) to pawpi_app;
