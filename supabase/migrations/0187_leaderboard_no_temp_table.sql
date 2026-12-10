-- 0187: app_leaderboard without a temporary table.
--
-- Same bug class as 0186 (app_activity_cohort): 0098's app_leaderboard drops and re-creates a temp table (_cohort) on
-- every call. Production logs a NOTICE 'table "_cohort" does not exist, skipping' on every leaderboard read, and on
-- pooled connections the sibling function failed with 42P01 for its temp table, which the route reads as
-- "not migrated" and the Care leagues card silently disappears. It is also catalog churn on a read path that runs
-- every time Hoy opens.
--
-- Same signature, same results (same cohort per flavor, same density gate, same ranking and limit), same security
-- (DEFINER, pinned search_path, app-only): the cohort is now a CTE inside one statement.
-- Rerunnable: create or replace + the revoke/grant pair.

create or replace function app_leaderboard(
  p_pet integer, p_owner integer, p_flavor text, p_week_start date,
  p_min_cohort integer, p_limit integer
)
returns table (
  pet_id integer, pet_name text, pet_handle text, pet_avatar text, xp integer, rank integer, is_me boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_breed text;
  v_area  text;
  v_optin boolean;
begin
  if not exists (select 1 from pets where id = p_pet and owner_user_id = p_owner) then
    return;
  end if;
  select breed, lb_area, lb_opt_in into v_breed, v_area, v_optin from pets where id = p_pet;

  if p_flavor = 'breed' then
    if v_breed is null or btrim(v_breed) = '' then return; end if;
  elsif p_flavor = 'neighborhood' then
    if not coalesce(v_optin, false) or v_area is null or btrim(v_area) = '' then return; end if;
  elsif p_flavor is distinct from 'friends' then
    return;
  end if;

  return query
  with cohort as (
    select p_pet as pid where p_flavor = 'friends'
    union
    select case when f.requester_pet_id = p_pet then f.receiver_pet_id else f.requester_pet_id end
    from pet_friendships f
    where p_flavor = 'friends'
      and f.status = 'accepted' and (f.requester_pet_id = p_pet or f.receiver_pet_id = p_pet)
    union
    select p.id from pets p
    where p_flavor = 'breed' and lower(p.breed) = lower(v_breed)
    union
    select p.id from pets p
    where p_flavor = 'neighborhood' and p.lb_opt_in = true and lower(p.lb_area) = lower(v_area)
  ), gate as (
    select count(*) as n from cohort
  ), scored as (
    select c.pid, app_pet_week_xp(c.pid, p_week_start) as xp
    from cohort c, gate g
    where g.n >= greatest(p_min_cohort, 1)   -- density gate: nothing comes back, the caller falls back
  ), ranked as (
    select s.pid, s.xp,
           rank() over (order by s.xp desc, s.pid asc) as rnk
    from scored s
  )
  select r.pid, pp.name::text, pp.handle::text, pp.avatar_url::text, r.xp, r.rnk::integer,
         (r.pid = p_pet) as is_me
  from ranked r
  join pets pp on pp.id = r.pid
  order by r.rnk asc
  limit greatest(p_limit, 1);
end;
$$;

revoke execute on function app_leaderboard(integer, integer, text, date, integer, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_leaderboard(integer, integer, text, date, integer, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_leaderboard(integer, integer, text, date, integer, integer) to pawpi_app;
