-- Verification for migration 0227 (pet_reproductive_cycles + pet_reproductive_cycle_notes).
-- Run AFTER applying 0227. EVERY row reads PASS. Read-only (catalog queries only).
with t as (
  select relname, relrowsecurity, relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname in ('pet_reproductive_cycles', 'pet_reproductive_cycle_notes') and c.relkind = 'r'
),
expected_idx(name) as (
  values ('idx_pet_reproductive_cycles_pet_id'), ('idx_pet_reproductive_cycles_owner'),
         ('idx_pet_reproductive_cycles_logged_by'), ('idx_pet_reproductive_cycle_notes_cycle_id'),
         ('idx_pet_reproductive_cycle_notes_pet_id')
),
expected_policy(tablename, policyname) as (
  values ('pet_reproductive_cycles', 'pet_reproductive_cycles_owner_all'),
         ('pet_reproductive_cycles', 'pet_reproductive_cycles_family_all'),
         ('pet_reproductive_cycle_notes', 'pet_reproductive_cycle_notes_owner_all'),
         ('pet_reproductive_cycle_notes', 'pet_reproductive_cycle_notes_family_all')
)
select 1 as ord,
       'both tables exist' as check_name,
       (select count(*)::text from t) as detail,
       case when (select count(*) from t) = 2 then 'PASS' else 'FAIL' end as status
union all
select 2,
       'row security is on and forced on both tables',
       (select string_agg(relname || ': enabled=' || relrowsecurity::text || ', forced=' || relforcerowsecurity::text, ' | ') from t),
       case when (select bool_and(relrowsecurity and relforcerowsecurity) from t) then 'PASS' else 'FAIL' end
union all
select 3,
       'owner + family policies exist on both tables',
       coalesce((select string_agg(tablename || '.' || policyname, ', ') from expected_policy
                 where (tablename, policyname) not in (
                   select tablename, policyname from pg_policies where schemaname = 'public'
                 )), '(all present)'),
       case when not exists (
         select 1 from expected_policy where (tablename, policyname) not in (
           select tablename, policyname from pg_policies where schemaname = 'public'
         )
       ) then 'PASS' else 'FAIL' end
union all
select 4,
       'the cycle-notes author_role check constraint is in place',
       coalesce((select conname from pg_constraint where conname = 'pet_reproductive_cycle_notes_author_role_check'), '(missing)'),
       case when exists (select 1 from pg_constraint where conname = 'pet_reproductive_cycle_notes_author_role_check')
            then 'PASS' else 'FAIL' end
union all
select 5,
       'all 5 supporting indexes exist',
       coalesce((select string_agg(name, ', ') from expected_idx
                 where name not in (select indexname from pg_indexes where schemaname = 'public')),
                '(all present)'),
       case when not exists (
         select 1 from expected_idx where name not in (select indexname from pg_indexes where schemaname = 'public')
       ) then 'PASS' else 'FAIL' end
union all
select 6,
       'logged_by stamping trigger is wired on both tables',
       (select string_agg(c.relname || ': ' || t.tgname, ' | ')
          from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname in ('pet_reproductive_cycles', 'pet_reproductive_cycle_notes')
            and t.tgname = 'trg_stamp_logged_by' and not t.tgisinternal),
       case when (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
                  where c.relname in ('pet_reproductive_cycles', 'pet_reproductive_cycle_notes')
                    and t.tgname = 'trg_stamp_logged_by' and not t.tgisinternal) = 2
            then 'PASS' else 'FAIL' end
order by ord;
