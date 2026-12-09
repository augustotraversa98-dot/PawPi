-- Verification for migration 0166 (admin_audit_log + app_admin_audit_record). Run in the Supabase SQL editor AFTER
-- applying 0166. EVERY row should read PASS (9 rows). Read-only: it inspects the catalog and writes nothing.
with
tbl as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'admin_audit_log' and c.relkind = 'r'
),
fn as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_admin_audit_record'
),
checks as (
  select 1 as ord, 'admin_audit_log exists with RLS enabled AND forced' as check_name,
         coalesce((select 'enabled=' || relrowsecurity || ' forced=' || relforcerowsecurity from tbl), '(missing)') as detail,
         case when exists (select 1 from tbl where relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'its only policy is the admin SELECT policy',
         coalesce((select string_agg(polname::text || ':' || polcmd::text, ',') from pg_policy where polrelid = (select oid from tbl)), '(none)'),
         case when (select count(*) from pg_policy where polrelid = (select oid from tbl)) = 1
               and exists (select 1 from pg_policy where polrelid = (select oid from tbl)
                           and polname = 'admin_audit_log_admin_read' and polcmd = 'r')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'pawpi_app can read it but cannot insert, update, delete or truncate (append-only)',
         'select=' || has_table_privilege('pawpi_app', 'public.admin_audit_log', 'select')
           || ' insert=' || has_table_privilege('pawpi_app', 'public.admin_audit_log', 'insert')
           || ' update=' || has_table_privilege('pawpi_app', 'public.admin_audit_log', 'update')
           || ' delete=' || has_table_privilege('pawpi_app', 'public.admin_audit_log', 'delete')
           || ' truncate=' || has_table_privilege('pawpi_app', 'public.admin_audit_log', 'truncate'),
         case when has_table_privilege('pawpi_app', 'public.admin_audit_log', 'select')
               and not has_table_privilege('pawpi_app', 'public.admin_audit_log', 'insert')
               and not has_table_privilege('pawpi_app', 'public.admin_audit_log', 'update')
               and not has_table_privilege('pawpi_app', 'public.admin_audit_log', 'delete')
               and not has_table_privilege('pawpi_app', 'public.admin_audit_log', 'truncate')
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'anon and authenticated have no privilege on the table',
         coalesce((select string_agg(r.rolname, ',') from pg_roles r
                   where r.rolname in ('anon', 'authenticated')
                     and (has_table_privilege(r.oid, 'public.admin_audit_log', 'select')
                          or has_table_privilege(r.oid, 'public.admin_audit_log', 'insert'))), 'none'),
         case when not exists (select 1 from pg_roles r
                               where r.rolname in ('anon', 'authenticated')
                                 and (has_table_privilege(r.oid, 'public.admin_audit_log', 'select')
                                      or has_table_privilege(r.oid, 'public.admin_audit_log', 'insert')))
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'app_admin_audit_record exists and is SECURITY DEFINER',
         coalesce((select 'definer=' || prosecdef::text from fn), '(missing)'),
         case when exists (select 1 from fn where prosecdef) then 'PASS' else 'FAIL' end

  union all
  select 6, 'its search_path is pinned to public, pg_temp',
         coalesce((select array_to_string(proconfig, ',') from fn), '(none)'),
         case when exists (select 1 from fn where 'search_path=public, pg_temp' = any (proconfig)) then 'PASS' else 'FAIL' end

  union all
  select 7, 'pawpi_app may execute it',
         coalesce((select has_function_privilege('pawpi_app', oid, 'execute')::text from fn), '(missing)'),
         case when exists (select 1 from fn where has_function_privilege('pawpi_app', oid, 'execute')) then 'PASS' else 'FAIL' end

  union all
  select 8, 'PUBLIC, anon and authenticated may NOT execute it',
         coalesce((select string_agg(r.rolname, ',') from fn, pg_roles r
                   where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute')), 'none')
           || ' / public=' || coalesce((select (exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                                                        where a.grantee = 0 and a.privilege_type = 'EXECUTE'))::text), '?'),
         case when exists (select 1 from fn)
               and not exists (select 1 from fn, pg_roles r
                               where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute'))
               and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end

  union all
  select 9, 'the action list and the metadata size limit are enforced (check constraints present)',
         coalesce((select string_agg(conname, ',' order by conname) from pg_constraint
                   where conrelid = (select oid from tbl) and contype = 'c'), '(none)'),
         case when (select count(*) from pg_constraint
                    where conrelid = (select oid from tbl) and contype = 'c'
                      and conname in ('admin_audit_log_action_chk', 'admin_audit_log_target_type_chk', 'admin_audit_log_metadata_chk')) = 3
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
