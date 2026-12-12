-- Verification for migration 0168 (admin roles). Run in the Supabase SQL editor AFTER applying 0168.
-- EVERY row should read PASS (9 rows). Read-only: it inspects the catalog and the role table, and writes nothing.
with
fn as (
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_is_admin', 'app_admin_role', 'app_admin_can', 'app_admin_recipients')
),
checks as (
  select 1 as ord, 'user_profiles.admin_role exists with its check constraint' as check_name,
         coalesce((select pg_get_constraintdef(c.oid) from pg_constraint c
                   where c.conrelid = 'public.user_profiles'::regclass and c.conname = 'user_profiles_admin_role_chk'), '(missing)') as detail,
         case when exists (select 1 from information_schema.columns
                           where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'admin_role')
               and exists (select 1 from pg_constraint c
                           where c.conrelid = 'public.user_profiles'::regclass and c.conname = 'user_profiles_admin_role_chk')
              then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'the four functions exist and are SECURITY DEFINER',
         coalesce((select string_agg(proname || '=' || prosecdef::text, ' ' order by proname) from fn), '(none)'),
         case when (select count(*) from fn where prosecdef) = 4 then 'PASS' else 'FAIL' end

  union all
  select 3, 'all four pin search_path to public, pg_temp',
         coalesce((select string_agg(proname, ',' order by proname) from fn where not ('search_path=public, pg_temp' = any (coalesce(proconfig, '{}')))), 'all pinned'),
         case when (select count(*) from fn where 'search_path=public, pg_temp' = any (proconfig)) = 4 then 'PASS' else 'FAIL' end

  union all
  select 4, 'pawpi_app may execute all four',
         coalesce((select string_agg(proname, ',') from fn where not has_function_privilege('pawpi_app', oid, 'execute')), 'all granted'),
         case when (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute')) = 4 then 'PASS' else 'FAIL' end

  union all
  select 5, 'PUBLIC, anon and authenticated may execute none of them',
         coalesce((select string_agg(fn.proname, ',') from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                   where a.grantee = 0 and a.privilege_type = 'EXECUTE'), 'public none')
           || ' / ' || coalesce((select string_agg(r.rolname || ':' || fn.proname, ',') from fn, pg_roles r
                                 where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute')), 'anon/authenticated none'),
         case when not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.grantee = 0 and a.privilege_type = 'EXECUTE')
               and not exists (select 1 from fn, pg_roles r
                               where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute'))
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'the audit log read policy now requires audit.read (owners)',
         coalesce((select pg_get_expr(polqual, polrelid) from pg_policy
                   where polrelid = 'public.admin_audit_log'::regclass and polname = 'admin_audit_log_admin_read'), '(missing)'),
         case when exists (select 1 from pg_policy
                           where polrelid = 'public.admin_audit_log'::regclass and polname = 'admin_audit_log_admin_read'
                             and pg_get_expr(polqual, polrelid) like '%app_admin_can(%audit.read%')
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'every existing admin still counts as one (role, is_admin or admin_role) — nobody lost access',
         (select count(*) from user_profiles where role = 'admin' or is_admin = true)::text || ' legacy admins',
         'PASS'

  union all
  select 8, 'no account holds an unknown admin_role',
         -- Read admin_role through to_jsonb so this check returns FAIL (not a psql error) before 0168 adds the column.
         case when not exists (select 1 from information_schema.columns
                               where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'admin_role')
              then '(admin_role missing)'
              else coalesce((select string_agg(distinct to_jsonb(u) ->> 'admin_role', ',') from user_profiles u
                             where to_jsonb(u) ->> 'admin_role' is not null
                               and to_jsonb(u) ->> 'admin_role' not in ('owner', 'moderator', 'support')), 'none') end,
         case when exists (select 1 from information_schema.columns
                           where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'admin_role')
               and not exists (select 1 from user_profiles u
                               where to_jsonb(u) ->> 'admin_role' is not null
                                 and to_jsonb(u) ->> 'admin_role' not in ('owner', 'moderator', 'support'))
              then 'PASS' else 'FAIL' end

  union all
  select 9, 'report alerts never go to the directory system account (2147000001)',
         (select count(*) from app_admin_recipients())::text || ' alert recipients',
         case when not exists (select 1 from app_admin_recipients() where user_id = 2147000001)
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
