-- Verification for migration 0231 (app_pet_ring_segments gains engaged_done; the streak advances on
-- any app action, not just a closed ring).
-- Run in the Supabase SQL editor AFTER applying 0231. EVERY row should read PASS.
-- Seeds a throwaway owner+pet+post+paw/bark in a rolled-back transaction. Safe to run any number of times.
begin;

insert into auth_users (id, name, email)
  values (990231, 'v0231', 'v0231@example.com');
insert into user_profiles (id, auth_user_id, username, onboarding_completed)
  values (990231, 990231, 'v0231', true);
insert into pets (id, owner_user_id, name, handle)
  values (990231, 990231, 'RingDog', 'v0231-ringdog');
insert into posts (id, user_id, pet_id, is_daily_update, post_date)
  values (990231, 990231, 990231, false, '2026-08-18');

select set_config('app.current_user_id', '990231', true);

with
fn as (
  select p.oid, p.proowner, p.proacl, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) as def
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'app_pet_ring_segments'
),
before as (
  select engaged_done from app_pet_ring_segments(990231, 'America/Buenos_Aires', date '2026-08-18')
),
checks as (
  select 1 as ord, 'app_pet_ring_segments(integer,text,date) exists exactly once' as check_name,
         (select count(*) from fn)::text || ' found' as detail,
         case when (select count(*) from fn) = 1 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'it is SECURITY DEFINER and pins search_path = public, pg_temp',
         coalesce(array_to_string(proconfig, ' '), '(none)'),
         case when prosecdef
               and exists (select 1 from unnest(coalesce(proconfig, '{}')) c
                           where replace(c, ' ', '') = 'search_path=public,pg_temp') then 'PASS' else 'FAIL' end
  from fn

  union all
  select 3, 'the owner-guard from 0137 is still in the body',
         case when def ilike '%app_owns_pet(p_pet)%' and def ilike '%app_user_has_pet_access(p_pet)%'
              then 'guard present' else 'guard MISSING' end,
         case when def ilike '%app_owns_pet(p_pet)%' and def ilike '%app_user_has_pet_access(p_pet)%' then 'PASS' else 'FAIL' end
  from fn

  union all
  select 4, 'with no like/comment yet, engaged_done is false',
         engaged_done::text,
         case when engaged_done = false then 'PASS' else 'FAIL' end
  from before

  union all
  select 5, 'pawpi_app can EXECUTE it',
         has_function_privilege('pawpi_app', oid, 'EXECUTE')::text,
         case when has_function_privilege('pawpi_app', oid, 'EXECUTE') then 'PASS' else 'FAIL' end
  from fn

  union all
  select 6, 'PUBLIC has no EXECUTE',
         count(*)::text || ' grant(s)',
         case when (select count(*) from fn) = 1 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fn f
  where exists (select 1 from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 7, 'anon / authenticated have no EXECUTE (roles absent = PASS)',
         count(*)::text || ' grant(s)',
         case when (select count(*) from fn) = 1 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fn f
  join pg_roles r on r.rolname in ('anon', 'authenticated')
  where has_function_privilege(r.oid, f.oid, 'EXECUTE')
)
select ord, check_name, detail, status from checks order by ord;

-- Liking the post today must flip engaged_done to true (own row, separate SELECT so the rolled-back
-- insert above doesn't change the checks list shape).
insert into post_paws (post_id, user_id) values (990231, 990231);
select 'liking a post today flips engaged_done to true' as check_name,
       engaged_done::text as detail,
       case when engaged_done = true then 'PASS' else 'FAIL' end as status
from app_pet_ring_segments(990231, 'America/Buenos_Aires', date '2026-08-18');

rollback;
