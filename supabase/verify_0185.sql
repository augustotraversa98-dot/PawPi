-- Verification for migration 0185 ("This isn't a pet" report reason + community auto-hide of posts).
-- Run in the Supabase SQL editor AFTER applying 0185. EVERY row should read PASS.
-- Safe to run before 0185 too (the migration workflow does): it then reads FAIL, never errors.
with checks as (
  select 1 as ord, 'content_reports reason CHECK allows not_a_pet' as check_name,
         coalesce((select pg_get_constraintdef(oid) from pg_constraint
                   where conrelid = 'public.content_reports'::regclass
                     and conname = 'content_reports_reason_check'), 'missing') as detail,
         case when exists (
           select 1 from pg_constraint
           where conrelid = 'public.content_reports'::regclass
             and conname = 'content_reports_reason_check'
             and pg_get_constraintdef(oid) like '%not_a_pet%'
             and pg_get_constraintdef(oid) like '%harassment%'
         ) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'posts.auto_hidden_at exists (timestamptz, nullable)',
         coalesce((select data_type||' / nullable='||is_nullable from information_schema.columns
                   where table_schema='public' and table_name='posts' and column_name='auto_hidden_at'), 'missing'),
         case when exists (
           select 1 from information_schema.columns
           where table_schema='public' and table_name='posts' and column_name='auto_hidden_at'
             and data_type = 'timestamp with time zone' and is_nullable = 'YES'
         ) then 'PASS' else 'FAIL' end

  union all
  select 3, 'partial index idx_content_reports_open_not_a_pet exists',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_indexes where schemaname='public' and indexname='idx_content_reports_open_not_a_pet'

  union all
  select 4, 'both triggers on content_reports are enabled',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_trigger
  where tgrelid = 'public.content_reports'::regclass and tgenabled <> 'D'
    and tgname in ('trg_content_reports_not_a_pet_auto_hide', 'trg_content_reports_not_a_pet_restore')

  union all
  select 5, 'both trigger functions are SECURITY DEFINER with pinned search_path',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef
    and p.proname in ('app_report_not_a_pet_auto_hide', 'app_report_not_a_pet_restore')
    and exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')

  union all
  select 6, 'trigger functions not executable by PUBLIC / anon / authenticated',
         count(*)::text||' / 0',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
  where n.nspname = 'public'
    and p.proname in ('app_report_not_a_pet_auto_hide', 'app_report_not_a_pet_restore')
    and a.privilege_type = 'EXECUTE'
    and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'))

  union all
  select 7, 'content_reports + posts still ENABLE + FORCE row level security',
         (select string_agg(relname||'='||relrowsecurity::text||'/'||relforcerowsecurity::text, ', ' order by relname)
          from pg_class where oid in ('public.content_reports'::regclass, 'public.posts'::regclass)),
         case when (select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
                    where oid in ('public.content_reports'::regclass, 'public.posts'::regclass))
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
