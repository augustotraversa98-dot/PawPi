-- 0190_voice_usage_meter.sql — an anonymous voice usage meter, plus two admin-only readers for the console's Overview.
--
-- Why: voice logging (Quick add, voice search, Historial) now runs on a paid speech-to-text provider (AssemblyAI credits,
-- 2026-12-10), and voice is for EVERYONE, whatever their "Help build anonymous pet insights" choice. The console needs to
-- see how much of the credit is used, and how many owners share or not, without tracking anyone.
--
--   voice_usage_daily             one row per UTC day and provider: takes, failed takes, seconds of audio. NO user id, no
--                                 audio, no transcript, no pet, no device. Written only by app_record_voice_usage.
--   app_record_voice_usage(...)   DEFINER (pawpi_app has no INSERT policy): adds one take to today's row (upsert).
--   app_admin_voice_usage(days)   DEFINER, app_is_admin() check: the daily rows of the last N days (max 400).
--   app_admin_insights_consent()  DEFINER, app_is_admin() check: counts only. Real accounts, how many have turned
--                                 insights sharing off (latest choice), how many changed it in the last 30 days.
--
-- HAND-APPLIED through the approval-gated "DB migration" workflow (or the SQL editor), then supabase/verify_0190.sql
-- (every row PASS). Until then the transcribe route skips the meter silently and the console shows "not set up yet".

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The meter
create table if not exists voice_usage_daily (
  day            date    not null,
  provider       text    not null,
  takes          integer not null default 0,
  failed         integer not null default 0,
  audio_seconds  numeric not null default 0,
  updated_at     timestamptz not null default now(),
  primary key (day, provider),
  constraint voice_usage_daily_provider_check check (provider ~ '^[a-z][a-z0-9_]{1,29}$'),
  constraint voice_usage_daily_counts_check   check (takes >= 0 and failed >= 0 and failed <= takes and audio_seconds >= 0)
);

alter table voice_usage_daily enable row level security;
alter table voice_usage_daily force  row level security;

-- Only admins read it; writes go through app_record_voice_usage (DEFINER) below.
drop policy if exists voice_usage_daily_admin_select on voice_usage_daily;
create policy voice_usage_daily_admin_select on voice_usage_daily
  for select
  using (app_is_admin());

comment on table voice_usage_daily is
  'Anonymous voice usage meter (0190): takes, failed takes and audio seconds per UTC day and speech-to-text provider. '
  'No user id, no content. For the provider bill only. Written only by app_record_voice_usage.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. The writer
create or replace function app_record_voice_usage(p_provider text, p_ok boolean, p_seconds numeric)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_seconds  numeric := least(greatest(coalesce(p_seconds, 0), 0), 3600);
  v_failed   integer := case when coalesce(p_ok, false) then 0 else 1 end;
begin
  if v_provider !~ '^[a-z][a-z0-9_]{1,29}$' then
    return false;
  end if;
  insert into voice_usage_daily as u (day, provider, takes, failed, audio_seconds)
  values ((now() at time zone 'utc')::date, v_provider, 1, v_failed, v_seconds)
  on conflict (day, provider) do update
     set takes         = u.takes + 1,
         failed        = u.failed + excluded.failed,
         audio_seconds = u.audio_seconds + excluded.audio_seconds,
         updated_at    = now();
  return true;
end;
$$;

revoke execute on function app_record_voice_usage(text, boolean, numeric) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_record_voice_usage(text, boolean, numeric) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_record_voice_usage(text, boolean, numeric) to pawpi_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Admin reader: the meter's daily rows
create or replace function app_admin_voice_usage(p_days integer)
returns table (
  day           date,
  provider      text,
  takes         integer,
  failed        integer,
  audio_seconds numeric
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app_is_admin() then
    raise exception 'app_admin_voice_usage: not an admin' using errcode = '42501';
  end if;

  return query
  select u.day, u.provider, u.takes, u.failed, u.audio_seconds
    from voice_usage_daily u
   where u.day >= (now() at time zone 'utc')::date - least(greatest(coalesce(p_days, 31), 1), 400)
   order by u.day, u.provider;
end;
$$;

revoke execute on function app_admin_voice_usage(integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_voice_usage(integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_voice_usage(integer) to pawpi_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Admin reader: insights sharing, counts only (who chose what is never returned)
create or replace function app_admin_insights_consent()
returns table (
  accounts           integer,
  sharing_off        integer,
  changed_30d        integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app_is_admin() then
    raise exception 'app_admin_insights_consent: not an admin' using errcode = '42501';
  end if;

  return query
  with people as (
    -- Same people as app_admin_overview (0167): no directory system account, no demo accounts.
    select up.id
      from user_profiles up
     where up.id <> 2147000001
       and not coalesce(up.is_demo, false)
  ), latest as (
    select distinct on (c.owner_user_id) c.owner_user_id, c.opted_in, c.created_at
      from insights_consents c
      join people p on p.id = c.owner_user_id
     order by c.owner_user_id, c.created_at desc, c.id desc
  )
  select
    (select count(*) from people)::integer,
    (select count(*) from latest where not latest.opted_in)::integer,
    (select count(*) from latest where latest.created_at >= now() - interval '30 days')::integer;
end;
$$;

revoke execute on function app_admin_insights_consent() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_insights_consent() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_insights_consent() to pawpi_app;
