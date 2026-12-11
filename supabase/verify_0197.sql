-- Verification for migration 0197 (email_verification_codes: confirm an email address before paid AI/voice).
-- Run in the Supabase SQL editor AFTER applying 0197. EVERY row should read PASS.
with checks as (
  select 1 as ord,
         'table present: email_verification_codes' as check_name,
         (count(*))::text as detail,
         case when count(*)=1 then 'PASS' else 'FAIL' end as status
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname='email_verification_codes'

  union all
  select 2,
         'RLS on+forced: email_verification_codes',
         (c.relrowsecurity and c.relforcerowsecurity)::text,
         case when c.relrowsecurity and c.relforcerowsecurity then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname='email_verification_codes'

  union all
  select 3,
         'policies: email_verification_codes (expect 1: admin select)',
         count(*)::text||' / 1 cmds='||coalesce(string_agg(distinct cmd, ','),'(none)'),
         case when count(*)=1 and bool_and(cmd='SELECT') then 'PASS' else 'FAIL' end
  from pg_policies where schemaname='public' and tablename='email_verification_codes'

  union all
  select 4,
         'SECURITY DEFINER + pinned search_path: both helpers (expect 2)',
         count(*)::text||' / 2',
         case when count(*)=2 and bool_and(p.prosecdef)
                   and bool_and(exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'))
              then 'PASS' else 'FAIL' end
  from pg_proc p
  where p.proname in ('app_create_email_verification_code','app_confirm_email_verification_code')
    and p.pronamespace=(select oid from pg_namespace where nspname='public')

  union all
  select 5,
         'pawpi_app EXECUTE on both helpers (expect 2)',
         count(*) filter (where has_function_privilege('pawpi_app', p.oid, 'EXECUTE'))::text||' / 2',
         case when count(*) filter (where has_function_privilege('pawpi_app', p.oid, 'EXECUTE'))=2
              then 'PASS' else 'FAIL' end
  from pg_proc p
  where p.proname in ('app_create_email_verification_code','app_confirm_email_verification_code')
    and p.pronamespace=(select oid from pg_namespace where nspname='public')

  union all
  select 6,
         'no EXECUTE for PUBLIC/anon/authenticated on either helper',
         count(*)::text||' grants',
         case when count(*)=0 then 'PASS' else 'FAIL' end
  from pg_proc p
  cross join pg_roles roles
  where p.proname in ('app_create_email_verification_code','app_confirm_email_verification_code')
    and p.pronamespace=(select oid from pg_namespace where nspname='public')
    and roles.rolname in ('anon','authenticated')
    and has_function_privilege(roles.oid, p.oid, 'EXECUTE')
)
select check_name, detail, status from checks order by ord, check_name;
