-- 0196_product_analytics.sql — anonymous daily counters of how people move through the app, for the admin console's
-- Product tab (funnels and drop-offs, paths between screens, exit screens, time per screen, taps, errors, slow screens).
--
-- WHY. Tats (2026-12-11): "a dashboard with funnels, flows people do, where they quit the app, bottlenecks, what they
-- click, time they spend on sections ... everything that can help us improve and make decisions."
--
-- WHERE THE NUMBERS COME FROM. The app already sends anonymous telemetry to POST /api/telemetry/events (random install
-- and session ids, never an account; the person can turn it off in Settings). The server already validates every event
-- against a closed registry (lib/telemetry/registry.js) and counts it for Grafana. It now ALSO adds each accepted event
-- to an in-memory tally and writes the tally here about once a minute (lib/telemetry/productCounts.js).
--
--   product_daily               one counter per UTC day × event × a × b × platform × app version. NO install id, no
--                               session id, no account, no pet, no text, no place: a and b are registry values only (a
--                               screen route template like /health, a tap target, a funnel step, a duration bucket).
--                               Written only by app_record_product (pawpi_app has no INSERT policy). 25 months kept.
--   app_record_product(rows)    DEFINER. Adds a batch of tallies (at most 2000 rows a call). Unknown events or values that
--                               are not short registry tokens are skipped, never stored raw.
--   app_admin_product(days, platform)        DEFINER, overview.read: the counters of the last N days, summed per event × a × b.
--   app_admin_product_daily(days, platform)  DEFINER, overview.read: per day, sessions / screen views / errors / exits.
--
--   event                a                      b
--   session_start        cold | warm            ''
--   session_end          last screen | none     duration bucket (lt10 … gte3600)
--   screen_view          screen                 ''
--   screen_time          screen                 duration bucket
--   screen_flow          from screen            to screen
--   tap                  screen                 tap target
--   funnel_step          funnel                 step
--   form_step            form                   step.action (view | complete | abandon | error)
--   error                screen                 kind (js | promise | render | network | api)
--   perf_screen_ready    screen                 ms bucket (lt100 … gte10000)
--   feature_used         feature                ''
--   nav_unexpected_redirect  from screen        to screen
--
-- HAND-APPLIED through the approval-gated "DB migration" workflow (or the SQL editor), then supabase/verify_0196.sql (every
-- row PASS). Until then the server skips the write silently and the Product tab says "not set up yet". Depends on 0168
-- (app_admin_can) for the readers.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The counters
create table if not exists product_daily (
  day          date    not null,
  event        text    not null,
  a            text    not null default '',
  b            text    not null default '',
  platform     text    not null default 'unknown',
  app_version  text    not null default 'unknown',
  events       integer not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (day, event, a, b, platform, app_version),
  constraint product_daily_event_check check (event = any (array[
    'session_start', 'session_end', 'screen_view', 'screen_time', 'screen_flow', 'tap', 'funnel_step', 'form_step',
    'error', 'perf_screen_ready', 'feature_used', 'nav_unexpected_redirect'
  ]::text[])),
  constraint product_daily_a_check        check (a ~ '^[a-z0-9_/:+.*-]{0,80}$'),
  constraint product_daily_b_check        check (b ~ '^[a-z0-9_/:+.*-]{0,80}$'),
  constraint product_daily_platform_check check (platform = any (array['ios', 'android', 'web', 'unknown']::text[])),
  constraint product_daily_version_check  check (app_version ~ '^[0-9a-z.+-]{1,24}$'),
  constraint product_daily_events_check   check (events >= 0)
);

alter table product_daily enable row level security;
alter table product_daily force  row level security;

-- Only admins read it; writes go through app_record_product (DEFINER) below.
drop policy if exists product_daily_admin_select on product_daily;
create policy product_daily_admin_select on product_daily
  for select
  using (app_is_admin());

comment on table product_daily is
  'Anonymous product analytics counters (0196): per UTC day, event, two registry values (screen, tap target, funnel step, '
  'duration bucket...), platform and app version. No install, session or account id. Written only by app_record_product.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. The writer
create or replace function app_record_product(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day     date := (now() at time zone 'utc')::date;
  v_applied integer := 0;
  v_new     boolean := false;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return 0;
  end if;

  with src as (
    select
      lower(coalesce(r->>'event', ''))                               as event,
      lower(coalesce(r->>'a', ''))                                   as a,
      lower(coalesce(r->>'b', ''))                                   as b,
      case when lower(coalesce(r->>'platform', '')) = any (array['ios', 'android', 'web'])
           then lower(r->>'platform') else 'unknown' end             as platform,
      case when lower(coalesce(r->>'app_version', '')) ~ '^[0-9a-z.+-]{1,24}$'
           then lower(r->>'app_version') else 'unknown' end          as app_version,
      case when coalesce(r->>'n', '') ~ '^[0-9]{1,6}$'
           then least((r->>'n')::integer, 100000) else 0 end         as n
    from (select value as r from jsonb_array_elements(p_rows) limit 2000) x
  ),
  ok as (
    select event, a, b, platform, app_version, sum(n)::integer as n
    from src
    where n > 0
      and event = any (array[
        'session_start', 'session_end', 'screen_view', 'screen_time', 'screen_flow', 'tap', 'funnel_step', 'form_step',
        'error', 'perf_screen_ready', 'feature_used', 'nav_unexpected_redirect'
      ])
      and a ~ '^[a-z0-9_/:+.*-]{0,80}$'
      and b ~ '^[a-z0-9_/:+.*-]{0,80}$'
    group by event, a, b, platform, app_version
  ),
  ins as (
    insert into product_daily as p (day, event, a, b, platform, app_version, events)
    select v_day, event, a, b, platform, app_version, n from ok
    on conflict (day, event, a, b, platform, app_version) do update
       set events     = p.events + excluded.events,
           updated_at = now()
    returning (xmax = 0) as is_new
  )
  select count(*)::integer, coalesce(bool_or(is_new), false) into v_applied, v_new from ins;

  -- Retention: a batch that opened a new key prunes counters older than 25 months (cheap, index-backed by the primary key).
  if v_new then
    delete from product_daily where day < (v_day - interval '25 months')::date;
  end if;
  return v_applied;
end;
$$;

revoke execute on function app_record_product(jsonb) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_record_product(jsonb) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_record_product(jsonb) to pawpi_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Admin readers
create or replace function app_admin_product(p_days integer default 30, p_platform text default null)
returns table (
  event   text,
  a       text,
  b       text,
  events  integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days     integer := least(greatest(coalesce(p_days, 30), 1), 400);
  v_platform text := nullif(lower(btrim(coalesce(p_platform, ''))), '');
begin
  if not app_admin_can('overview.read') then
    raise exception 'app_admin_product: not allowed' using errcode = '42501';
  end if;

  return query
  select p.event, p.a, p.b, sum(p.events)::integer
    from product_daily p
   where p.day >= ((now() at time zone 'utc')::date - (v_days - 1))
     and (v_platform is null or p.platform = v_platform)
   group by p.event, p.a, p.b
   order by 4 desc
   limit 20000;
end;
$$;

revoke execute on function app_admin_product(integer, text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_product(integer, text) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_product(integer, text) to pawpi_app;

create or replace function app_admin_product_daily(p_days integer default 30, p_platform text default null)
returns table (
  day           date,
  sessions      integer,
  screen_views  integer,
  errors        integer,
  exits         integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days     integer := least(greatest(coalesce(p_days, 30), 1), 400);
  v_platform text := nullif(lower(btrim(coalesce(p_platform, ''))), '');
  v_today    date := (now() at time zone 'utc')::date;
begin
  if not app_admin_can('overview.read') then
    raise exception 'app_admin_product_daily: not allowed' using errcode = '42501';
  end if;

  return query
  with days as (
    select generate_series(v_today - (v_days - 1), v_today, interval '1 day')::date as d
  ),
  c as (
    select p.day,
           sum(p.events) filter (where p.event = 'session_start')::integer as sessions,
           sum(p.events) filter (where p.event = 'screen_view')::integer   as screen_views,
           sum(p.events) filter (where p.event = 'error')::integer         as errors,
           sum(p.events) filter (where p.event = 'session_end')::integer   as exits
      from product_daily p
     where p.day >= v_today - (v_days - 1)
       and (v_platform is null or p.platform = v_platform)
     group by p.day
  )
  select days.d, coalesce(c.sessions, 0), coalesce(c.screen_views, 0), coalesce(c.errors, 0), coalesce(c.exits, 0)
    from days left join c on c.day = days.d
   order by days.d;
end;
$$;

revoke execute on function app_admin_product_daily(integer, text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_product_daily(integer, text) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_product_daily(integer, text) to pawpi_app;
