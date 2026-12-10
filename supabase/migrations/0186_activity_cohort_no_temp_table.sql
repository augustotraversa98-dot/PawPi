-- 0186: app_activity_cohort without a temporary table.
--
-- Production logs showed the function failing now and then with 42P01 'relation "_cohort_walks" does not exist'
-- (inside the function, on pooled connections). The route treats 42P01 as "not migrated yet", so the owner
-- silently lost the "dogs like yours" comparison on the activity card. Creating and dropping a temp table on
-- every call is also catalog churn on a read path.
--
-- Same signature, same results, same security (DEFINER, pinned search_path, app-only): the cohort is now one CTE
-- and every number comes from a single statement, so there is nothing to create, drop or go stale.
-- Rerunnable: create or replace + the revoke/grant pair.

create or replace function app_activity_cohort(
  p_pet integer, p_owner integer, p_week_start date, p_min_cohort integer
)
returns table (cohort_size integer, above_median boolean, percentile integer, breed_label text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_breed text;
  v_age   integer;
  v_my    integer := 0;
  v_size  integer := 0;
  v_below integer := 0;
  v_at_or_below integer := 0;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if not exists (select 1 from pets where id = p_pet and owner_user_id = p_owner) then
    return;
  end if;
  select p.breed, a.age_years into v_breed, v_age
  from pets p
  cross join lateral app_pet_age(p.birthday, p.age_estimate_months, p.age_estimated_on,
                                 p.age_years, p.age_months, v_today) a
  where p.id = p_pet;
  if v_breed is null or btrim(v_breed) = '' or v_age is null then
    return;  -- no breed/age → no cohort; personal history only
  end if;

  -- Weekly walk count per cohort member (same breed, age within ±1 year), computed in each owner's tz.
  with cohort as (
    select p.id as pid,
           (select count(*) from health_walk_logs w
             where w.pet_id = p.id
               and w.start_time >= (p_week_start::timestamp) at time zone coalesce(u.timezone,'America/Buenos_Aires')
               and w.start_time <  ((p_week_start + 7)::timestamp) at time zone coalesce(u.timezone,'America/Buenos_Aires')
           )::integer as walks
    from pets p join user_profiles u on u.id = p.owner_user_id
    cross join lateral app_pet_age(p.birthday, p.age_estimate_months, p.age_estimated_on,
                                   p.age_years, p.age_months, v_today) a
    where lower(p.breed) = lower(v_breed)
      and a.age_years is not null and abs(a.age_years - v_age) <= 1
  ),
  me as (
    select coalesce((select c.walks from cohort c where c.pid = p_pet), 0) as walks
  )
  select (select count(*) from cohort)::integer,
         me.walks,
         (select count(*) from cohort c where c.pid <> p_pet and c.walks < me.walks)::integer,
         (select count(*) from cohort c where c.walks <= me.walks)::integer
    into v_size, v_my, v_below, v_at_or_below
  from me;

  if v_size < greatest(p_min_cohort, 2) then
    return query select v_size, false, 0, v_breed;  -- too sparse; route falls back
    return;
  end if;

  return query select
    v_size,
    (v_at_or_below * 2 >= v_size) as above_median,        -- at/above the middle
    case when v_size > 1 then round(100.0 * v_below / (v_size - 1))::integer else 0 end as percentile,
    v_breed;
end;
$$;

revoke execute on function app_activity_cohort(integer, integer, date, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_activity_cohort(integer, integer, date, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_activity_cohort(integer, integer, date, integer) to pawpi_app;
