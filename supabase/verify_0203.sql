-- Verification for migration 0203 (pet sharing stays per pet; Juan / Ines / Catalina audit 2026-12-12).
-- Run in the Supabase SQL editor AFTER applying 0203. EVERY row should read PASS.
-- Read-only (catalog queries only). Safe to run any number of times.
with
fam_t(tab) as (values
  ('health_food_logs'), ('health_general_checks'), ('health_medical_care_logs'), ('health_mobility_logs'),
  ('health_pee_logs'), ('health_photo_checks'), ('health_poo_logs'), ('health_vomit_logs'), ('health_walk_logs'),
  ('health_weight_logs'), ('health_wellness_logs'), ('health_timeline_events'),
  ('pet_allergies'), ('pet_conditions'), ('pet_lab_results'), ('pet_surgeries'), ('vet_documents'),
  ('reminder_dismissals'), ('vet_notes')),
pol as (select * from pg_policies where schemaname = 'public'),
fam_ok as (
  select count(*) as n from fam_t f join pol p on p.tablename = f.tab and p.policyname = f.tab || '_family_all' and p.cmd = 'ALL'
  where p.qual ilike '%app_user_has_pet_family(pet_id)%'
    and p.with_check ilike '%app_user_has_pet_family(pet_id)%' and p.with_check ilike '%owner_user_id%' and p.with_check ilike '%pets%'
),
checks as (
  select 1 as ord, 'the 19 family write policies tie every row to the pet''s owner' as check_name,
         (select n from fam_ok)::text || ' / 19' as detail,
         case when (select n from fam_ok) = 19 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'routines_family_write ties every row to the pet''s owner',
         coalesce((select with_check from pol where tablename = 'routines' and policyname = 'routines_family_write'), '(missing)'),
         case when exists (select 1 from pol where tablename = 'routines' and policyname = 'routines_family_write'
                           and with_check ilike '%app_user_has_pet_family(pet_id)%' and with_check ilike '%pets%')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'care ring / streak / household prefs: own-row policies check the pet, grantee policies anchor to the owner',
         (select count(*) from pol
          where (tablename, policyname) in (('pet_care_days', 'pet_care_days_owner_all'), ('pet_streaks', 'pet_streaks_owner_all'),
                                            ('household_leaderboard_prefs', 'household_leaderboard_prefs_owner_all'))
            and with_check ilike '%app_owns_pet(pet_id)%')::text || ' / 3 own-row, '
         || (select count(*) from pol
          where (tablename, policyname) in (('pet_care_days', 'pet_care_days_caregiver_all'), ('pet_streaks', 'pet_streaks_caregiver_all'))
            and with_check ilike '%app_user_has_pet_access(pet_id)%' and with_check ilike '%pets%')::text || ' / 2 grantee',
         case when (select count(*) from pol
                    where (tablename, policyname) in (('pet_care_days', 'pet_care_days_owner_all'), ('pet_streaks', 'pet_streaks_owner_all'),
                                                      ('household_leaderboard_prefs', 'household_leaderboard_prefs_owner_all'))
                      and with_check ilike '%app_owns_pet(pet_id)%') = 3
               and (select count(*) from pol
                    where (tablename, policyname) in (('pet_care_days', 'pet_care_days_caregiver_all'), ('pet_streaks', 'pet_streaks_caregiver_all'))
                      and with_check ilike '%app_user_has_pet_access(pet_id)%' and with_check ilike '%pets%') = 2
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'the private-follow guard exempts only the followed pet''s owner; accept refuses self-approval',
         'guard: ' || case when pg_get_functiondef('public.app_guard_private_follow()'::regprocedure) ilike '%not app_owns_pet(new.followed_pet_id)%'
                           then 'owner only' else 'OLD' end
         || ', accept: ' || case when pg_get_functiondef('public.app_accept_follow_request(integer)'::regprocedure) ilike '%app_user_manages_pet(r.requester_pet_id)%'
                                 then 'no self-approval' else 'OLD' end,
         case when pg_get_functiondef('public.app_guard_private_follow()'::regprocedure) ilike '%not app_owns_pet(new.followed_pet_id)%'
               and pg_get_functiondef('public.app_accept_follow_request(integer)'::regprocedure) ilike '%app_user_manages_pet(r.requester_pet_id)%'
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'ending a share ends the grantee''s follows of a private pet (trigger on pet_caregivers, enabled)',
         coalesce((select tgname || ' (' || tgenabled::text || ')' from pg_trigger
                   where tgrelid = 'public.pet_caregivers'::regclass and tgname = 'trg_pet_caregivers_end_follows'), '(missing)'),
         case when exists (select 1 from pg_trigger where tgrelid = 'public.pet_caregivers'::regclass
                           and tgname = 'trg_pet_caregivers_end_follows' and tgenabled = 'O')
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'app_pet_caregivers_end_follows: pinned search_path, pawpi_app may run it, PUBLIC may not',
         coalesce((select array_to_string(proconfig, ',') from pg_proc where oid = to_regprocedure('public.app_pet_caregivers_end_follows()')), '(missing)'),
         case when to_regprocedure('public.app_pet_caregivers_end_follows()') is not null
               and (select proconfig::text ilike '%search_path=public, pg_temp%' from pg_proc where oid = to_regprocedure('public.app_pet_caregivers_end_follows()'))
               and has_function_privilege('pawpi_app', to_regprocedure('public.app_pet_caregivers_end_follows()'), 'execute')
               and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                               where p.oid = to_regprocedure('public.app_pet_caregivers_end_follows()') and a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
