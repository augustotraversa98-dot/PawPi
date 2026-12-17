-- 0218_insights_general_check.sql — the General Check's eight areas into the anonymous pet insights (extends 0182).
--
-- WHY. Tats (2026-12-17): "when do small dog owners start to see that the teeth of the dogs are falling out ... all of
-- these are just random examples but it's information. That's what we want to gather." PawPi ALREADY records that: the
-- General Check marks eight areas (eyes, ears, teeth, skin, paws, face, mood, energy) as "usual" or "changed" and
-- attaches findings from a fixed list (redness, swelling, discharge, bad_smell, limping, excessive_licking, hair_loss,
-- wound, other). app_refresh_insights read vomit, poo, pee, mobility, walks, food and weight, and stopped there, so none
-- of it reached the aggregates and a question about teeth by breed and age had no cell to answer it.
--
-- WHAT THIS ADDS. Two more passes inside app_refresh_insights, writing into the SAME insights_aggregates table:
--
--   share_area_changed   dims { species, breed?, age_band?, size_band?, area } — of the pets whose owner LOOKED at that
--                        area this month, the share marked "changed". The denominator is "looked at", so an area nobody
--                        checks never reads as healthy.
--   pets_with_finding    dims { species, finding } — how many pets had that finding at all this month. Kept coarse
--                        (species only) on purpose: a finding crossed with breed AND age would cut the cells so thin
--                        that the k floor would drop nearly all of them, and a near-empty cell invites over-reading.
--
-- PRIVACY. Nothing new is collected and no consent changes. Every value read here is a CODE the app wrote, never the
-- owner's words: the flat teeth_status / energy / mood columns hold free text in two languages ("ok", "usual", "alta",
-- "juguetón" in today's rows) and are deliberately NOT read. The same opt-out ledger (insights_consents, NO ROW =
-- CONTRIBUTING), the same exclusion of demo and banned accounts, and the same k floor of 10 DISTINCT OWNERS per cell as
-- 0182; insights_aggregates_k_check enforces that floor in the database, so a cell under 10 owners is refused even if
-- this SQL were wrong. Covered by the published policy's "Anonymous pet insights" (privacy.en.md / .es.md, section 5):
-- "whether a vomiting episode, a walk or a weight was logged in a month" is the same kind of fact as "whether the teeth
-- area was marked changed". No ids, names, notes or photos of any kind.
--
-- IDEMPOTENT. app_refresh_insights still deletes the month's rows first and rebuilds; the two inserts use
-- ON CONFLICT DO NOTHING so a grouping set that produces the same cell twice cannot abort the run.
--
-- The function is unchanged above the new block: SECURITY DEFINER with a pinned search_path, re-granted to pawpi_app
-- only. HAND-APPLIED through the approval-gated "DB migration" workflow, then supabase/verify_0218.sql (every row PASS).

create or replace function app_refresh_insights(p_month date)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  k_owners   constant integer := 10;
  k_events   constant integer := 10;
  v_from     date := date_trunc('month', coalesce(p_month, (now() at time zone 'utc')::date))::date;
  v_to       date := (date_trunc('month', coalesce(p_month, (now() at time zone 'utc')::date)) + interval '1 month')::date;
  v_weeks    numeric;
  v_written  integer := 0;
  v_n        integer;
begin
  v_weeks := greatest(1, (least(v_to, (now() at time zone 'utc')::date + 1) - v_from))::numeric / 7;

  delete from insights_aggregates where period_month = v_from;

  -- ── pet_health ──
  with consent as (
    select distinct on (owner_user_id) owner_user_id, opted_in
      from insights_consents
     -- The CURRENT choice applies to every month rebuilt, past ones included: an opt-out also leaves history.
     order by owner_user_id, created_at desc, id desc
  ), owners as (
    -- On by default: every real account, except those whose latest choice is "off".
    select up.id as owner_user_id
      from user_profiles up
      left join consent c on c.owner_user_id = up.id
     where coalesce(c.opted_in, true)
       and coalesce(up.is_demo, false) = false
       and up.banned_at is null
  ), cohort as (
    select p.*
      from pets p
      join owners o on o.owner_user_id = p.owner_user_id
  ), v as (
    select pet_id, sum(coalesce(number_of_episodes, 1)) as episodes, bool_or(coalesce(diarrhea_present, false)) as diarrhea
      from health_vomit_logs
     where logged_at >= v_from and logged_at < v_to and pet_id in (select id from cohort)
     group by pet_id
  ), po as (
    select pet_id,
           bool_or(coalesce(blood, false)) as blood,
           bool_or(lower(coalesce(shape, '')) ~ '(liquid|watery|diarr|liquida|acuosa)') as loose
      from health_poo_logs
     where logged_at >= v_from and logged_at < v_to and pet_id in (select id from cohort)
     group by pet_id
  ), pe as (
    select pet_id,
           bool_or(coalesce(difficulty_peeing, false) or coalesce(pain_or_crying, false) or coalesce(blood_visible, false)) as urinary,
           bool_or(coalesce(increased_thirst, false)) as thirst
      from health_pee_logs
     where logged_at >= v_from and logged_at < v_to and pet_id in (select id from cohort)
     group by pet_id
  ), mo as (
    select pet_id,
           bool_or(coalesce(limping, false) or coalesce(stiffness, false) or coalesce(difficulty_standing, false)
                   or coalesce(difficulty_stairs_or_jumping, false) or coalesce(pain_signs, false)) as mobility
      from health_mobility_logs
     where logged_at >= v_from and logged_at < v_to and pet_id in (select id from cohort)
     group by pet_id
  ), wa as (
    select pet_id, sum(greatest(coalesce(duration_minutes, 0), 0)) as minutes, count(*) as walks
      from health_walk_logs
     where start_time >= v_from and start_time < v_to and pet_id in (select id from cohort)
     group by pet_id
  ), fo as (
    select pet_id, count(*) as meals
      from health_food_logs
     where logged_at >= v_from and logged_at < v_to and pet_id in (select id from cohort)
     group by pet_id
  ), we as (
    select distinct on (pet_id) pet_id,
           case when lower(coalesce(weight_unit, 'lbs')) in ('kg', 'kgs', 'kilogram', 'kilograms') then weight
                else weight * 0.45359237 end as kg
      from health_weight_logs
     where logged_at < v_to and pet_id in (select id from cohort) and weight > 0
     order by pet_id, logged_at desc, id desc
  ), we_month as (
    select distinct pet_id
      from health_weight_logs
     where logged_at >= v_from and logged_at < v_to and pet_id in (select id from cohort)
  ), feat as (
    select c.id as pet_id,
           c.owner_user_id,
           coalesce(nullif(lower(btrim(c.species)), ''), 'dog') as species,
           coalesce(nullif(lower(btrim(regexp_replace(c.breed, '\s+', ' ', 'g'))), ''), 'unknown') as breed,
           case
             when age_m is null then 'unknown'
             when age_m < 12 then 'under_1'
             when age_m < 48 then '1_3'
             when age_m < 96 then '4_7'
             when age_m < 132 then '8_10'
             else '11_plus'
           end as age_band,
           case
             when kg is null then 'unknown'
             when kg < 5 then 'toy'
             when kg < 10 then 'small'
             when kg < 25 then 'medium'
             when kg < 45 then 'large'
             else 'giant'
           end as size_band,
           kg,
           coalesce(v.episodes, 0) > 0 as vomit,
           coalesce(v.diarrhea, false) or coalesce(po.loose, false) as diarrhea,
           coalesce(po.blood, false) as stool_blood,
           coalesce(pe.urinary, false) as urinary,
           coalesce(pe.thirst, false) as thirst,
           coalesce(mo.mobility, false) as mobility,
           coalesce(wa.minutes, 0) as walk_minutes,
           wa.pet_id is not null as walks
      from cohort c
      left join v  on v.pet_id  = c.id
      left join po on po.pet_id = c.id
      left join pe on pe.pet_id = c.id
      left join mo on mo.pet_id = c.id
      left join wa on wa.pet_id = c.id
      left join fo on fo.pet_id = c.id
      left join we on we.pet_id = c.id
      left join we_month wm on wm.pet_id = c.id
      cross join lateral (
        select case
                 when c.birthday is not null then
                   (extract(year from age(v_to, c.birthday)) * 12 + extract(month from age(v_to, c.birthday)))::integer
                 when c.age_estimate_months is not null and c.age_estimated_on is not null then
                   c.age_estimate_months
                   + (extract(year from age(v_to, c.age_estimated_on)) * 12 + extract(month from age(v_to, c.age_estimated_on)))::integer
                 when c.age_years is not null or c.age_months is not null then
                   coalesce(c.age_years, 0) * 12 + coalesce(c.age_months, 0)
               end as age_m
      ) a
     -- Only pets with at least one log this month are "active" and enter the denominators.
     where v.pet_id is not null or po.pet_id is not null or pe.pet_id is not null or mo.pet_id is not null
        or wa.pet_id is not null or fo.pet_id is not null or wm.pet_id is not null
  ), cells as (
    select jsonb_strip_nulls(jsonb_build_object(
             'species',   species,
             'breed',     case when grouping(breed) = 0 then breed end,
             'age_band',  case when grouping(age_band) = 0 then age_band end,
             'size_band', case when grouping(size_band) = 0 then size_band end
           )) as dims,
           count(*)                      as pets,
           count(distinct owner_user_id) as owners,
           avg(vomit::int)               as share_vomit,
           avg(diarrhea::int)            as share_diarrhea,
           avg(stool_blood::int)         as share_stool_blood,
           avg(urinary::int)             as share_urinary_signs,
           avg(thirst::int)              as share_increased_thirst,
           avg(mobility::int)            as share_mobility_signs,
           avg(walks::int)               as share_walk_logged,
           sum(walk_minutes) / nullif(count(*) filter (where walks), 0) / v_weeks as walk_minutes_per_week,
           percentile_cont(0.5) within group (order by kg) as median_weight_kg,
           count(kg)                     as pets_with_weight
      from feat
     group by grouping sets (
       (species),
       (species, age_band),
       (species, size_band),
       (species, breed),
       (species, breed, age_band)
     )
    having count(distinct owner_user_id) >= k_owners
  )
  insert into insights_aggregates (dataset, period_month, dims, metric, value, sample_pets, sample_owners)
  select 'pet_health', v_from, c.dims, m.metric, round(m.value::numeric, 4), c.pets, c.owners
    from cells c
   cross join lateral (values
     ('active_pets',            c.pets::numeric),
     ('share_vomit',            c.share_vomit),
     ('share_diarrhea',         c.share_diarrhea),
     ('share_stool_blood',      c.share_stool_blood),
     ('share_urinary_signs',    c.share_urinary_signs),
     ('share_increased_thirst', c.share_increased_thirst),
     ('share_mobility_signs',   c.share_mobility_signs),
     ('share_walk_logged',      c.share_walk_logged),
     ('walk_minutes_per_week',  c.walk_minutes_per_week),
     -- A median from fewer than 10 weights would describe too few animals: leave it out.
     ('median_weight_kg',       case when c.pets_with_weight >= k_owners then c.median_weight_kg::numeric end)
   ) as m(metric, value)
   where m.value is not null;
  get diagnostics v_n = row_count;
  v_written := v_written + v_n;

  -- ── demand ──
  with cells as (
    select jsonb_strip_nulls(jsonb_build_object(
             'category',       category,
             'area',           case when grouping(area) = 0 then coalesce(area, 'unknown') end,
             'wanted_weekday', case when grouping(wanted_weekday) = 0 then coalesce(wanted_weekday::text, 'any') end,
             'wanted_part',    case when grouping(wanted_part) = 0 then coalesce(wanted_part, 'any') end
           )) as dims,
           count(*)                                   as searches,
           avg((result_bucket = '0')::int)            as share_zero_results,
           avg((result_bucket in ('0', '1-2'))::int)  as share_two_or_fewer_results,
           avg(lead_days)                             as avg_lead_days
      from demand_signals
     where occurred_on >= v_from and occurred_on < v_to
     group by grouping sets (
       (category),
       (category, area),
       (category, wanted_weekday),
       (category, wanted_part),
       (category, area, wanted_weekday)
     )
    having count(*) >= k_events
  )
  insert into insights_aggregates (dataset, period_month, dims, metric, value, sample_events)
  select 'demand', v_from, c.dims, m.metric, round(m.value::numeric, 4), c.searches
    from cells c
   cross join lateral (values
     ('searches',                   c.searches::numeric),
     ('share_zero_results',         c.share_zero_results),
     ('share_two_or_fewer_results', c.share_two_or_fewer_results),
     ('avg_lead_days',              c.avg_lead_days)
   ) as m(metric, value)
   where m.value is not null;
  get diagnostics v_n = row_count;
  v_written := v_written + v_n;

  -- Retention: raw demand signals are kept 25 months (two full years of monthly comparisons), then pruned.
  delete from demand_signals where occurred_on < ((now() at time zone 'utc')::date - interval '25 months');


  -- ── general check: the eight areas the owner looks at, and what they found ──
  -- WHY (Tats, 2026-12-17): "when do small dog owners start to see that the teeth of the dogs are falling out" — the
  -- General Check already records exactly that, area by area, but nothing read it into the aggregates. Everything here
  -- is a CODE the app wrote (status "usual" | "changed", findings from a fixed list), never the owner's words. The
  -- table's flat per-area text columns hold the owner's own wording, in either language, and are deliberately NOT read
  -- here -- verify_0218.sql row 4 fails the build if any of them is ever named inside this function.
  with owners as (
    select up.id as owner_user_id
      from user_profiles up
      left join lateral (
        select opted_in from insights_consents ic
         where ic.owner_user_id = up.id order by created_at desc, id desc limit 1
      ) c on true
     where coalesce(c.opted_in, true)
       and coalesce(up.is_demo, false) = false
       and up.banned_at is null
  ), cohort as (
    select p.* from pets p join owners o on o.owner_user_id = p.owner_user_id
  ), checks as (
    select gc.pet_id, gc.areas
      from health_general_checks gc
     where gc.logged_at >= v_from and gc.logged_at < v_to
       and gc.pet_id in (select id from cohort)
       and jsonb_typeof(gc.areas) = 'object'
  ), seen as (
    -- One row per pet × area actually looked at, with whether it was marked changed and what was found.
    select c.pet_id,
           a.key as area,
           bool_or(a.value ->> 'status' = 'changed') as changed,
           coalesce(jsonb_agg(f.finding) filter (where f.finding is not null), '[]'::jsonb) as findings
      from checks c
      cross join lateral jsonb_each(c.areas) as a(key, value)
      left join lateral (
        select x as finding
          from jsonb_array_elements_text(case when jsonb_typeof(a.value -> 'changes') = 'array'
                                              then a.value -> 'changes' else '[]'::jsonb end) as x
         where x = any (array['redness','swelling','discharge','bad_smell','limping','excessive_licking',
                              'hair_loss','wound','other']::text[])
      ) f on true
     where jsonb_typeof(a.value) = 'object'
       and a.key = any (array['eyes','ears','teeth','skin','paws','face','mood','energy']::text[])
     group by c.pet_id, a.key
  ), feat as (
    select s.pet_id,
           s.area,
           s.changed,
           s.findings,
           c.owner_user_id,
           coalesce(nullif(lower(btrim(c.species)), ''), 'dog') as species,
           coalesce(nullif(lower(btrim(regexp_replace(c.breed, '\s+', ' ', 'g'))), ''), 'unknown') as breed,
           case
             when age_m is null then 'unknown'
             when age_m < 12 then 'under_1'
             when age_m < 48 then '1_3'
             when age_m < 96 then '4_7'
             when age_m < 132 then '8_10'
             else '11_plus'
           end as age_band,
           case
             when w.kg is null then 'unknown'
             when w.kg < 5 then 'toy'
             when w.kg < 10 then 'small'
             when w.kg < 25 then 'medium'
             when w.kg < 45 then 'large'
             else 'giant'
           end as size_band
      from seen s
      join cohort c on c.id = s.pet_id
      left join lateral (
        select case when lower(coalesce(weight_unit, 'lbs')) in ('kg', 'kgs', 'kilogram', 'kilograms') then weight
                    else weight * 0.45359237 end as kg
          from health_weight_logs wl
         where wl.pet_id = c.id and wl.logged_at < v_to and wl.weight > 0
         order by wl.logged_at desc, wl.id desc limit 1
      ) w on true
      cross join lateral (
        select case
                 when c.birthday is not null then
                   (extract(year from age(v_to, c.birthday)) * 12 + extract(month from age(v_to, c.birthday)))::integer
                 when c.age_estimate_months is not null and c.age_estimated_on is not null then
                   c.age_estimate_months
                   + (extract(year from age(v_to, c.age_estimated_on)) * 12 + extract(month from age(v_to, c.age_estimated_on)))::integer
                 when c.age_years is not null or c.age_months is not null then
                   coalesce(c.age_years, 0) * 12 + coalesce(c.age_months, 0)
               end as age_m
      ) a
  ), area_cells as (
    -- Of the pets whose owner LOOKED at this area, the share marked changed. The denominator is "looked at", so an
    -- area nobody checks never reads as healthy.
    select jsonb_strip_nulls(jsonb_build_object(
             'species',   species,
             'breed',     case when grouping(breed) = 0 then breed end,
             'age_band',  case when grouping(age_band) = 0 then age_band end,
             'size_band', case when grouping(size_band) = 0 then size_band end,
             'area',      area
           )) as dims,
           count(*)                      as pets,
           count(distinct owner_user_id) as owners,
           avg(changed::int)             as share_changed
      from feat
     group by area, grouping sets (
       (species),
       (species, age_band),
       (species, size_band),
       (species, breed),
       (species, breed, age_band)
     )
    having count(distinct owner_user_id) >= k_owners
  )
  insert into insights_aggregates (dataset, period_month, dims, metric, value, sample_pets, sample_owners)
  select 'pet_health', v_from, c.dims, 'share_area_changed', round(c.share_changed::numeric, 4), c.pets, c.owners
    from area_cells c
   where c.share_changed is not null
  on conflict (dataset, period_month, dims, metric) do nothing;
  get diagnostics v_n = row_count;
  v_written := v_written + v_n;

  -- The findings themselves, so "a changed mouth" can be read as "bad smell" rather than left unexplained.
  with owners as (
    select up.id as owner_user_id
      from user_profiles up
      left join lateral (
        select opted_in from insights_consents ic
         where ic.owner_user_id = up.id order by created_at desc, id desc limit 1
      ) c on true
     where coalesce(c.opted_in, true)
       and coalesce(up.is_demo, false) = false
       and up.banned_at is null
  ), cohort as (
    select p.* from pets p join owners o on o.owner_user_id = p.owner_user_id
  ), found as (
    select gc.pet_id, c.owner_user_id,
           coalesce(nullif(lower(btrim(c.species)), ''), 'dog') as species,
           x as finding
      from health_general_checks gc
      join cohort c on c.id = gc.pet_id
      cross join lateral jsonb_each(gc.areas) as a(key, value)
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(a.value -> 'changes') = 'array' then a.value -> 'changes' else '[]'::jsonb end
      ) as x
     where gc.logged_at >= v_from and gc.logged_at < v_to
       and jsonb_typeof(gc.areas) = 'object'
       and jsonb_typeof(a.value) = 'object'
       -- The SAME closed list of areas as the pass above. Without this an area key PawPi does not define would be
       -- dropped from share_area_changed but its findings still counted here, which is the kind of quiet mismatch
       -- that makes an aggregate untrustworthy.
       and a.key = any (array['eyes','ears','teeth','skin','paws','face','mood','energy']::text[])
       and x = any (array['redness','swelling','discharge','bad_smell','limping','excessive_licking',
                           'hair_loss','wound','other']::text[])
  ), finding_cells as (
    select jsonb_strip_nulls(jsonb_build_object('species', species, 'finding', finding)) as dims,
           count(distinct pet_id)        as pets,
           count(distinct owner_user_id) as owners
      from found
     group by species, finding
    having count(distinct owner_user_id) >= k_owners
  )
  insert into insights_aggregates (dataset, period_month, dims, metric, value, sample_pets, sample_owners)
  select 'pet_health', v_from, c.dims, 'pets_with_finding', c.pets::numeric, c.pets, c.owners
    from finding_cells c
  on conflict (dataset, period_month, dims, metric) do nothing;
  get diagnostics v_n = row_count;
  v_written := v_written + v_n;

  return v_written;
end;
$$;

-- Re-granted because CREATE OR REPLACE keeps the old privileges, but a future rebuild from this file alone must not
-- leave the function PUBLIC-executable (Postgres makes new functions PUBLIC-executable by default).
revoke execute on function app_refresh_insights(date) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_refresh_insights(date) from %I', r);
    end if;
  end loop;
end $$;
grant execute on function app_refresh_insights(date) to pawpi_app;
