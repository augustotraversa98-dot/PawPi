-- 0167_admin_overview_users.sql — read-only numbers and account metadata for the admin console (Overview + Users).
--
-- Two SECURITY DEFINER readers. DEFINER because they count rows (accounts, posts, reports, app registrations) that no
-- single caller's RLS shows; each one starts with an app_is_admin() check and raises for anyone else. No new table.
--
-- What they return, and nothing more:
--   app_admin_overview()          counts only: new accounts (24 h / 7 d / 30 d), accounts seen in the app (7 d / 30 d),
--                                 visible posts (all / 24 h), open reports + when the oldest was filed, pending business
--                                 requests.
--   app_admin_search_users(q, n)  account metadata only: id, handle, created, last seen in the app, role, admin flag,
--                                 banned at, reports against the account. Search by handle (prefix), exact email, or id.
--                                 The email is only ever an INPUT: it is never returned. No names, no content, no pets,
--                                 no health or medical data.
--
-- "Seen in the app" = the latest device registration (device_push_tokens.updated_at, refreshed each time the app registers
-- for notifications). PawPi stores no other activity time. Accounts without notifications never show as seen: the
-- console says so next to the number.
--
-- Not counted as people: the directory's system account (2147000001, 0124) and demo accounts (is_demo, 0111).
--
-- HAND-APPLIED: paste into the Supabase SQL editor after merge, then run supabase/verify_0167.sql (every row PASS).
-- Until then the console's Overview and Users screens show "not set up yet" (the API answers `unavailable`).

create or replace function app_admin_overview()
returns table (
  new_users_24h             integer,
  new_users_7d              integer,
  new_users_30d             integer,
  seen_users_7d             integer,
  seen_users_30d            integer,
  posts_total               integer,
  posts_24h                 integer,
  open_reports              integer,
  oldest_open_report_at     timestamptz,
  pending_business_requests integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app_is_admin() then
    raise exception 'app_admin_overview: not an admin' using errcode = '42501';
  end if;

  return query
  with people as (
    select up.id, up.created_at
    from user_profiles up
    where up.id <> 2147000001
      and not up.is_demo
  ),
  seen as (
    select t.user_id, max(t.updated_at) as seen_at
    from device_push_tokens t
    join people p on p.id = t.user_id
    group by t.user_id
  ),
  open_r as (
    select r.created_at
    from content_reports r
    where r.status = 'open' and r.deleted_at is null
  )
  select
    (select count(*) from people where created_at >= now() - interval '24 hours')::integer,
    (select count(*) from people where created_at >= now() - interval '7 days')::integer,
    (select count(*) from people where created_at >= now() - interval '30 days')::integer,
    (select count(*) from seen where seen_at >= now() - interval '7 days')::integer,
    (select count(*) from seen where seen_at >= now() - interval '30 days')::integer,
    (select count(*) from posts where hidden_at is null)::integer,
    (select count(*) from posts where hidden_at is null and created_at >= now() - interval '24 hours')::integer,
    (select count(*) from open_r)::integer,
    (select min(created_at) from open_r),
    (select count(*) from provider_claims where status = 'pending')::integer;
end;
$$;

revoke execute on function app_admin_overview() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_overview() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_overview() to pawpi_app;

-- ─────────────────────────────────────────────────────────────────────────────
create or replace function app_admin_search_users(p_query text, p_limit integer default 25)
returns table (
  id               integer,
  username         text,
  created_at       timestamptz,
  last_seen_at     timestamptz,
  role             text,
  is_admin         boolean,
  banned_at        timestamptz,
  reports_against  integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q      text := btrim(coalesce(p_query, ''));
  v_limit  integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_prefix text;
begin
  if not app_is_admin() then
    raise exception 'app_admin_search_users: not an admin' using errcode = '42501';
  end if;
  if length(v_q) < 2 or length(v_q) > 320 then
    return;
  end if;
  -- A handle prefix, with LIKE wildcards taken literally.
  v_prefix := replace(replace(replace(lower(ltrim(v_q, '@')), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  with found as (
    select up.id, up.username, up.created_at, up.role, up.is_admin, up.banned_at
    from user_profiles up
    left join auth_users au on au.id = up.auth_user_id
    where up.id <> 2147000001
      and (
        (v_q ~ '^[0-9]{1,10}$' and up.id = v_q::integer)
        or (position('@' in v_q) > 1 and lower(au.email) = lower(v_q))
        or (position('@' in v_q) <= 1 and lower(up.username) like v_prefix)
      )
    order by up.created_at desc, up.id desc
    limit v_limit
  ),
  -- Reports against each account: the same author resolution the moderation queue uses (0116), counted, never listed.
  against as (
    select r.author_id, count(*)::integer as n
    from app_admin_list_reports_v2(null) r
    where r.author_id in (select f.id from found f)
    group by r.author_id
  )
  select
    f.id,
    f.username::text,
    f.created_at,
    (select max(t.updated_at) from device_push_tokens t where t.user_id = f.id),
    f.role::text,
    (f.is_admin or f.role = 'admin'),
    f.banned_at,
    coalesce(a.n, 0)
  from found f
  left join against a on a.author_id = f.id
  order by f.created_at desc, f.id desc;
end;
$$;

revoke execute on function app_admin_search_users(text, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_search_users(text, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_search_users(text, integer) to pawpi_app;
