-- Verification for migration 0189 (admin console second factor: table admin_totp).
-- Run AFTER applying 0189 (the DB migration workflow runs it before and after). EVERY row should read PASS (5 rows).
-- Before 0189 is applied it returns the same 5 rows reading FAIL (never an error). Read-only: it writes nothing.
with
tbl as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'admin_totp' and c.relkind = 'r'
),
checks as (
  select 1 as ord, 'admin_totp exists with RLS enabled AND forced' as check_name,
         coalesce((select 'enabled=' || relrowsecurity || ' forced=' || relforcerowsecurity from tbl), '(missing)') as detail,
         case when exists (select 1 from tbl where relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'its only policy is the owner-only policy (user_id = current_app_user_id(), all commands)',
         coalesce((select string_agg(polname::text || ':' || polcmd::text, ',' order by polname)
                   from pg_policy where polrelid = (select oid from tbl)), '(none)'),
         case when (select count(*) from pg_policy where polrelid = (select oid from tbl)) = 1
               and exists (select 1 from pg_policy where polrelid = (select oid from tbl)
                             and polname = 'admin_totp_owner_all' and polcmd = '*'
                             and pg_get_expr(polqual, polrelid) like '%current_app_user_id()%'
                             and pg_get_expr(polwithcheck, polrelid) like '%current_app_user_id()%')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'pawpi_app can select, insert, update and delete',
         coalesce((select 'select=' || has_table_privilege('pawpi_app', oid, 'select')
                     || ' insert=' || has_table_privilege('pawpi_app', oid, 'insert')
                     || ' update=' || has_table_privilege('pawpi_app', oid, 'update')
                     || ' delete=' || has_table_privilege('pawpi_app', oid, 'delete') from tbl), '(missing)'),
         case when exists (select 1 from tbl
                           where has_table_privilege('pawpi_app', oid, 'select')
                             and has_table_privilege('pawpi_app', oid, 'insert')
                             and has_table_privilege('pawpi_app', oid, 'update')
                             and has_table_privilege('pawpi_app', oid, 'delete'))
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'anon, authenticated and PUBLIC hold no privilege on it',
         coalesce((select string_agg(r.rolname, ',') from pg_roles r, tbl
                   where r.rolname in ('anon', 'authenticated')
                     and (has_table_privilege(r.rolname, tbl.oid, 'select') or has_table_privilege(r.rolname, tbl.oid, 'insert')
                       or has_table_privilege(r.rolname, tbl.oid, 'update') or has_table_privilege(r.rolname, tbl.oid, 'delete'))),
                  case when exists (select 1 from tbl) then 'none' else '(missing)' end),
         case when exists (select 1 from tbl)
               and not exists (select 1 from pg_roles r, tbl
                               where r.rolname in ('anon', 'authenticated')
                                 and (has_table_privilege(r.rolname, tbl.oid, 'select') or has_table_privilege(r.rolname, tbl.oid, 'insert')
                                   or has_table_privilege(r.rolname, tbl.oid, 'update') or has_table_privilege(r.rolname, tbl.oid, 'delete')))
               and not exists (select 1 from pg_class c, tbl, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                               where c.oid = tbl.oid and a.grantee = 0)
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'secret_enc only accepts encrypted values (check constraint present)',
         coalesce((select string_agg(conname::text, ',') from pg_constraint
                   where conrelid = (select oid from tbl) and contype = 'c'), '(none)'),
         case when exists (select 1 from pg_constraint where conrelid = (select oid from tbl) and contype = 'c'
                             and pg_get_constraintdef(oid) like '%enc:v1:%')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
