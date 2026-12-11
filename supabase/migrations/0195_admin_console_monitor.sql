-- 0195_admin_console_monitor.sql — the admin console shows data on arrival (monitor), not only after a search.
--
-- Four SECURITY DEFINER readers. DEFINER because they count or list rows (accounts, pets, posts, businesses, bookings)
-- that no single caller's RLS shows; each starts with an app_admin_can() check (0168) and raises for anyone else.
-- No new table, no write.
--
--   app_admin_totals()                       all-time totals for the Overview: accounts (and banned), pets, visible posts,
--                                            real businesses (and how many published / verified), directory listings,
--                                            bookings (all / 30 d), pending business requests.            overview.read
--   app_admin_daily(p_days)                  one row per day (last 1-90 days, Buenos Aires calendar): new accounts, new
--                                            pets, new posts, new bookings. For the sign-ups chart.        overview.read
--   app_admin_list_users(p_view, n, offset)  the Users screen before any search: newest | seen | reported | banned |
--                                            business | admins. Same account metadata as 0167's search, plus how many
--                                            pets and posts the account has (counts only). No email, name, content,
--                                            pet or health data.                                           users.read
--   app_admin_list_businesses(p_view, n, o)  the Businesses screen before any search: real | pending | published |
--                                            draft | directory. Same fields as 0169's search (no claim evidence, note,
--                                            email or person's name), plus bookings in the last 30 days.   claims.read
--
-- Left out everywhere, like 0167/0178: the directory's system account (2147000001), demo/test accounts (is_demo, which
-- includes the 0191 test-data account 2147000002) and demo/test businesses (providers.is_demo).
--
-- Depends on 0166-0169 (app_admin_can from 0168, the reports reader from 0116 via 0167's pattern).
-- HAND-APPLIED after 0168: approve the DB migration run, or paste into the Supabase SQL editor, then run
-- supabase/verify_0195.sql (every row PASS). Until then the console falls back to its search-only screens.

-- ── app_admin_totals() ───────────────────────────────────────────────────────────
create or replace function app_admin_totals()
returns table (
  accounts_total        integer,
  accounts_banned       integer,
  pets_total            integer,
  posts_total           integer,
  businesses_total      integer,
  businesses_published  integer,
  businesses_verified   integer,
  directory_listings    integer,
  bookings_total        integer,
  bookings_30d          integer,
  pending_claims        integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app_admin_can('overview.read') then
    raise exception 'app_admin_totals: not allowed' using errcode = '42501';
  end if;

  return query
  with people as (
    select up.id, up.banned_at
    from user_profiles up
    where up.id <> 2147000001 and not up.is_demo
  ),
  real_biz as (
    select p.id, p.status, p.claim_status
    from providers p
    where not p.is_demo
      and p.owner_user_profile_id is distinct from 2147000001
  ),
  bookings as (
    select a.created_at
    from vet_appointments a
    join real_biz b on b.id = a.provider_id
    where a.deleted_at is null
  )
  select
    (select count(*) from people)::integer,
    (select count(*) from people where banned_at is not null)::integer,
    (select count(*) from pets pt join people pp on pp.id = pt.owner_user_id)::integer,
    (select count(*) from posts po join people pp on pp.id = po.user_id where po.hidden_at is null)::integer,
    (select count(*) from real_biz)::integer,
    (select count(*) from real_biz where status = 'published')::integer,
    (select count(*) from real_biz where claim_status in ('claimed', 'verified'))::integer,
    (select count(*) from providers p where p.owner_user_profile_id = 2147000001 and not p.is_demo)::integer,
    (select count(*) from bookings)::integer,
    (select count(*) from bookings where created_at >= now() - interval '30 days')::integer,
    (select count(*) from provider_claims where status = 'pending')::integer;
end;
$$;

revoke execute on function app_admin_totals() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_totals() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_totals() to pawpi_app;

-- ── app_admin_daily(p_days) ──────────────────────────────────────────────────────
create or replace function app_admin_daily(p_days integer default 30)
returns table (
  day           date,
  new_accounts  integer,
  new_pets      integer,
  new_posts     integer,
  new_bookings  integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days  integer := least(greatest(coalesce(p_days, 30), 1), 90);
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_from  timestamptz;
begin
  if not app_admin_can('overview.read') then
    raise exception 'app_admin_daily: not allowed' using errcode = '42501';
  end if;
  v_from := ((v_today - (v_days - 1))::timestamp) at time zone 'America/Argentina/Buenos_Aires';

  return query
  with days as (
    select generate_series(v_today - (v_days - 1), v_today, interval '1 day')::date as d
  ),
  people as (
    select up.id, up.created_at
    from user_profiles up
    where up.id <> 2147000001 and not up.is_demo
  ),
  acc as (
    select (created_at at time zone 'America/Argentina/Buenos_Aires')::date as d, count(*)::integer as n
    from people where created_at >= v_from group by 1
  ),
  pt as (
    select (p.created_at at time zone 'America/Argentina/Buenos_Aires')::date as d, count(*)::integer as n
    from pets p join people pp on pp.id = p.owner_user_id
    where p.created_at >= v_from group by 1
  ),
  po as (
    select (p.created_at at time zone 'America/Argentina/Buenos_Aires')::date as d, count(*)::integer as n
    from posts p join people pp on pp.id = p.user_id
    where p.created_at >= v_from and p.hidden_at is null group by 1
  ),
  bk as (
    select (a.created_at at time zone 'America/Argentina/Buenos_Aires')::date as d, count(*)::integer as n
    from vet_appointments a
    join providers pr on pr.id = a.provider_id
    where a.created_at >= v_from and a.deleted_at is null
      and not pr.is_demo and pr.owner_user_profile_id is distinct from 2147000001
    group by 1
  )
  select days.d, coalesce(acc.n, 0), coalesce(pt.n, 0), coalesce(po.n, 0), coalesce(bk.n, 0)
  from days
  left join acc on acc.d = days.d
  left join pt on pt.d = days.d
  left join po on po.d = days.d
  left join bk on bk.d = days.d
  order by days.d;
end;
$$;

revoke execute on function app_admin_daily(integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_daily(integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_daily(integer) to pawpi_app;

-- ── app_admin_list_users(p_view, p_limit, p_offset) ──────────────────────────────
create or replace function app_admin_list_users(p_view text default 'newest', p_limit integer default 50, p_offset integer default 0)
returns table (
  id               integer,
  username         text,
  created_at       timestamptz,
  last_seen_at     timestamptz,
  role             text,
  is_admin         boolean,
  banned_at        timestamptz,
  reports_against  integer,
  pets             integer,
  posts            integer,
  total            integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_view   text := coalesce(nullif(btrim(p_view), ''), 'newest');
  v_limit  integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
begin
  if not app_admin_can('users.read') then
    raise exception 'app_admin_list_users: not allowed' using errcode = '42501';
  end if;
  if v_view not in ('newest', 'seen', 'reported', 'banned', 'business', 'admins') then
    raise exception 'app_admin_list_users: unknown view' using errcode = '22023';
  end if;

  return query
  with people as (
    select up.id, up.username, up.created_at, up.role, (up.is_admin or up.role = 'admin') as is_admin, up.banned_at
    from user_profiles up
    where up.id <> 2147000001 and not up.is_demo
  ),
  seen as (
    select t.user_id, max(t.updated_at) as seen_at
    from device_push_tokens t
    group by t.user_id
  ),
  -- Reports against each account: the moderation queue's own author resolution (0116), counted, never listed.
  against as (
    select r.author_id, count(*)::integer as n
    from app_admin_list_reports_v2(null) r
    group by r.author_id
  ),
  rows_ as (
    select p.*, s.seen_at, coalesce(a.n, 0) as n_reports
    from people p
    left join seen s on s.user_id = p.id
    left join against a on a.author_id = p.id
    where case v_view
      when 'seen' then s.seen_at is not null
      when 'reported' then coalesce(a.n, 0) > 0
      when 'banned' then p.banned_at is not null
      when 'business' then p.role in ('vet', 'business', 'shelter')
      when 'admins' then p.is_admin
      else true
    end
  ),
  page as (
    select r.*, (count(*) over ())::integer as total_rows
    from rows_ r
    order by
      case when v_view = 'seen' then r.seen_at end desc nulls last,
      case when v_view = 'reported' then r.n_reports end desc nulls last,
      case when v_view = 'banned' then r.banned_at end desc nulls last,
      r.created_at desc, r.id desc
    limit v_limit offset v_offset
  )
  select
    pg.id,
    pg.username::text,
    pg.created_at,
    pg.seen_at,
    pg.role::text,
    pg.is_admin,
    pg.banned_at,
    pg.n_reports,
    (select count(*) from pets pt where pt.owner_user_id = pg.id)::integer,
    (select count(*) from posts po where po.user_id = pg.id and po.hidden_at is null)::integer,
    pg.total_rows
  from page pg
  order by
    case when v_view = 'seen' then pg.seen_at end desc nulls last,
    case when v_view = 'reported' then pg.n_reports end desc nulls last,
    case when v_view = 'banned' then pg.banned_at end desc nulls last,
    pg.created_at desc, pg.id desc;
end;
$$;

revoke execute on function app_admin_list_users(text, integer, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_list_users(text, integer, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_list_users(text, integer, integer) to pawpi_app;

-- ── app_admin_list_businesses(p_view, p_limit, p_offset) ─────────────────────────
create or replace function app_admin_list_businesses(p_view text default 'real', p_limit integer default 50, p_offset integer default 0)
returns table (
  id                   integer,
  name                 text,
  slug                 text,
  provider_type        text,
  status               text,
  claim_status         text,
  source               text,
  is_directory_listing boolean,
  owner_user_id        integer,
  owner_username       text,
  created_at           timestamptz,
  bookings_30d         integer,
  claims               jsonb,
  total                integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_view   text := coalesce(nullif(btrim(p_view), ''), 'real');
  v_limit  integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
begin
  if not app_admin_can('claims.read') then
    raise exception 'app_admin_list_businesses: not allowed' using errcode = '42501';
  end if;
  if v_view not in ('real', 'pending', 'published', 'draft', 'directory') then
    raise exception 'app_admin_list_businesses: unknown view' using errcode = '22023';
  end if;

  return query
  with picked as (
    select p.*, (count(*) over ())::integer as total_rows
    from providers p
    where not p.is_demo
      and case v_view
        when 'directory' then p.owner_user_profile_id = 2147000001
        when 'pending' then exists (select 1 from provider_claims c where c.provider_id = p.id and c.status = 'pending')
        when 'published' then p.owner_user_profile_id is distinct from 2147000001 and p.status = 'published'
        when 'draft' then p.owner_user_profile_id is distinct from 2147000001 and p.status <> 'published'
        else p.owner_user_profile_id is distinct from 2147000001
      end
    order by p.created_at desc, p.id desc
    limit v_limit offset v_offset
  )
  select
    p.id,
    p.name::text,
    p.slug::text,
    p.provider_type::text,
    p.status::text,
    p.claim_status::text,
    p.source::text,
    (p.owner_user_profile_id = 2147000001),
    case when p.owner_user_profile_id = 2147000001 then null else p.owner_user_profile_id end,
    case when p.owner_user_profile_id = 2147000001 then null else own.username::text end,
    p.created_at,
    (select count(*) from vet_appointments a
      where a.provider_id = p.id and a.deleted_at is null and a.created_at >= now() - interval '30 days')::integer,
    coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id,
               'status', c.status,
               'method', c.method,
               'created_at', c.created_at,
               'decided_at', c.decided_at,
               'claimant_username', claimant.username,
               'decided_by_username', reviewer.username
             ) order by c.created_at desc, c.id desc)
      from provider_claims c
      left join user_profiles claimant on claimant.id = c.claimant_user_profile_id
      left join user_profiles reviewer on reviewer.id = c.decided_by
      where c.provider_id = p.id
    ), '[]'::jsonb),
    p.total_rows
  from picked p
  left join user_profiles own on own.id = p.owner_user_profile_id
  order by p.created_at desc, p.id desc;
end;
$$;

revoke execute on function app_admin_list_businesses(text, integer, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_list_businesses(text, integer, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_list_businesses(text, integer, integer) to pawpi_app;
