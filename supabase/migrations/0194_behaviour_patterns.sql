-- 0194_behaviour_patterns.sql — anonymous daily counters of WHAT people do with voice + AI, search, reminders and booking.
--
-- WHY. Tats (2026-12-10): "we need to understand behaviour and patterns": what owners log (food, walks, meds…), what Quick add
-- (voice or typed, parsed by Claude) proposes vs what they keep, which reminders they set up, what they look for ("vet near me",
-- "walker Monday") and whether they end up booking. The admin console shows the patterns. No person is ever tracked.
--
--   behaviour_daily             one counter row per UTC day × surface × action × category × input × outcome × part of day ×
--                               platform. NO user id, no pet, no text, no transcript, no audio, no device, no place. Written
--                               only by app_record_behaviour (pawpi_app has no INSERT policy).
--   app_record_behaviour(...)   DEFINER. Adds n to today's counter for a fixed vocabulary. Counts ONLY a signed-in, real
--                               owner who has NOT turned "Help build anonymous pet insights" off (0182: latest
--                               insights_consents row; no row = contributing), and never a demo or testing account (0191
--                               sees_test_data). Everyone else still uses every feature; their use just isn't counted.
--                               Raw rows older than 25 months are pruned (same window as demand_signals, 0182).
--   app_admin_behaviour(days)   DEFINER, app_is_admin() check: the counter rows of the last N days (max 400).
--
-- Vocabulary (anything else is refused, never stored raw):
--   surface/action  quick_add: proposed | saved | nothing | failed      (voice or typed Quick add, parsed by Claude)
--                   history_edit: edited | failed                       (voice edit of the log history)
--                   search: searched                                    (Services "free on…" search)
--                   booking: booked | refused                           (a booking request at a business)
--                   reminder: created                                   (a reminder / routine created, any way)
--   category        ^[a-z][a-z_]{1,39}$  (item kind: food, walk, medication, vaccination…; service: vet, walker…)
--   input           voice | text | tap | unknown
--   outcome         ok | empty | failed | refused | r0 | r1_2 | r3_9 | r10_plus | unknown   (r* = search result buckets)
--   part_of_day     night (0-5) | morning (6-11) | afternoon (12-17) | evening (18-23) | unknown, from the person's local hour
--   platform        ios | android | web | unknown
--
-- HAND-APPLIED through the approval-gated "DB migration" workflow (or the SQL editor), then supabase/verify_0194.sql (every
-- row PASS). Until then the app skips the counter silently and the console shows "not set up yet".

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The counters
create table if not exists behaviour_daily (
  day          date    not null,
  surface      text    not null,
  action       text    not null,
  category     text    not null default 'none',
  input        text    not null default 'unknown',
  outcome      text    not null default 'ok',
  part_of_day  text    not null default 'unknown',
  platform     text    not null default 'unknown',
  events       integer not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (day, surface, action, category, input, outcome, part_of_day, platform),
  constraint behaviour_daily_surface_check  check (surface = any (array['quick_add','history_edit','search','booking','reminder']::text[])),
  constraint behaviour_daily_action_check   check (action ~ '^[a-z][a-z_]{1,19}$'),
  constraint behaviour_daily_category_check check (category ~ '^[a-z][a-z_]{1,39}$'),
  constraint behaviour_daily_input_check    check (input = any (array['voice','text','tap','unknown']::text[])),
  constraint behaviour_daily_outcome_check  check (outcome = any (array['ok','empty','failed','refused','r0','r1_2','r3_9','r10_plus','unknown']::text[])),
  constraint behaviour_daily_part_check     check (part_of_day = any (array['night','morning','afternoon','evening','unknown']::text[])),
  constraint behaviour_daily_platform_check check (platform = any (array['ios','android','web','unknown']::text[])),
  constraint behaviour_daily_events_check   check (events >= 0)
);

alter table behaviour_daily enable row level security;
alter table behaviour_daily force  row level security;

-- Only admins read it; writes go through app_record_behaviour (DEFINER) below.
drop policy if exists behaviour_daily_admin_select on behaviour_daily;
create policy behaviour_daily_admin_select on behaviour_daily
  for select
  using (app_is_admin());

comment on table behaviour_daily is
  'Anonymous behaviour counters (0194): per UTC day, what people do with Quick add (voice/typed), history edit, search, '
  'booking and reminders, by category, input, outcome, part of day and platform. No user id, no content. Only owners who '
  'contribute to anonymous insights (0182) are counted. Written only by app_record_behaviour.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. The writer
create or replace function app_record_behaviour(
  p_surface    text,
  p_action     text,
  p_category   text,
  p_input      text,
  p_outcome    text,
  p_local_hour integer,
  p_platform   text,
  p_count      integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user     integer := current_app_user_id();
  v_surface  text := lower(btrim(coalesce(p_surface, '')));
  v_action   text := lower(btrim(coalesce(p_action, '')));
  v_category text := coalesce(nullif(lower(btrim(coalesce(p_category, ''))), ''), 'none');
  v_input    text := lower(btrim(coalesce(p_input, '')));
  v_outcome  text := coalesce(nullif(lower(btrim(coalesce(p_outcome, ''))), ''), 'ok');
  v_platform text := lower(btrim(coalesce(p_platform, '')));
  v_part     text;
  v_count    integer := least(greatest(coalesce(p_count, 1), 1), 50);
  v_day      date := (now() at time zone 'utc')::date;
  v_new      boolean;
begin
  -- Nobody signed in, an opted-out owner, a demo or a testing account: not counted (the feature itself is unaffected).
  if v_user is null then
    return false;
  end if;
  if not coalesce((
        select c.opted_in from insights_consents c
         where c.owner_user_id = v_user
         order by c.created_at desc, c.id desc
         limit 1
      ), true) then
    return false;
  end if;
  if exists (select 1 from user_profiles up
              where up.id = v_user and (coalesce(up.is_demo, false) or coalesce(up.sees_test_data, false))) then
    return false;
  end if;

  if not (
       (v_surface = 'quick_add'    and v_action = any (array['proposed','saved','nothing','failed']))
    or (v_surface = 'history_edit' and v_action = any (array['edited','failed']))
    or (v_surface = 'search'       and v_action = 'searched')
    or (v_surface = 'booking'      and v_action = any (array['booked','refused']))
    or (v_surface = 'reminder'     and v_action = 'created')
  ) then
    return false;
  end if;
  if v_category !~ '^[a-z][a-z_]{1,39}$' then
    v_category := 'other';
  end if;
  if not (v_input = any (array['voice','text','tap'])) then
    v_input := 'unknown';
  end if;
  if not (v_outcome = any (array['ok','empty','failed','refused','r0','r1_2','r3_9','r10_plus'])) then
    v_outcome := 'unknown';
  end if;
  if not (v_platform = any (array['ios','android','web'])) then
    v_platform := 'unknown';
  end if;
  v_part := case
              when p_local_hour is null or p_local_hour < 0 or p_local_hour > 23 then 'unknown'
              when p_local_hour < 6  then 'night'
              when p_local_hour < 12 then 'morning'
              when p_local_hour < 18 then 'afternoon'
              else 'evening'
            end;

  insert into behaviour_daily as b (day, surface, action, category, input, outcome, part_of_day, platform, events)
  values (v_day, v_surface, v_action, v_category, v_input, v_outcome, v_part, v_platform, v_count)
  on conflict (day, surface, action, category, input, outcome, part_of_day, platform) do update
     set events     = b.events + excluded.events,
         updated_at = now()
  returning (xmax = 0) into v_new;

  -- Retention: the first row of a new key prunes counters older than 25 months (cheap, index-backed by the primary key).
  if v_new then
    delete from behaviour_daily where day < (v_day - interval '25 months')::date;
  end if;
  return true;
end;
$$;

revoke execute on function app_record_behaviour(text, text, text, text, text, integer, text, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_record_behaviour(text, text, text, text, text, integer, text, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_record_behaviour(text, text, text, text, text, integer, text, integer) to pawpi_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Admin reader
create or replace function app_admin_behaviour(p_days integer)
returns table (
  day          date,
  surface      text,
  action       text,
  category     text,
  input        text,
  outcome      text,
  part_of_day  text,
  platform     text,
  events       integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app_is_admin() then
    raise exception 'app_admin_behaviour: not an admin' using errcode = '42501';
  end if;

  return query
  select b.day, b.surface, b.action, b.category, b.input, b.outcome, b.part_of_day, b.platform, b.events
    from behaviour_daily b
   where b.day >= (now() at time zone 'utc')::date - least(greatest(coalesce(p_days, 31), 1), 400)
   order by b.day, b.surface, b.action;
end;
$$;

revoke execute on function app_admin_behaviour(integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_behaviour(integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_behaviour(integer) to pawpi_app;
