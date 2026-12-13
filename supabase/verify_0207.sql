-- Verification for migration 0207 (editing a log in Registrar > Historial, "last edited"). Run in the Supabase SQL
-- editor AFTER applying 0207. EVERY row should read PASS. Read-only (catalog queries only).
with
t(name) as (
  values
    ('health_food_logs'),
    ('health_walk_logs'),
    ('health_poo_logs'),
    ('health_pee_logs'),
    ('health_vomit_logs'),
    ('health_weight_logs'),
    ('health_mobility_logs'),
    ('health_general_checks')
),
fn as (select p.oid, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) as def from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'app_stamp_log_edit'),
checks as (
  select 1 as ord, 'all 8 log tables have edited_at (timestamptz, nullable)' as check_name,
         (select count(*) from t join information_schema.columns c on c.table_schema = 'public' and c.table_name = t.name
            and c.column_name = 'edited_at' and c.data_type = 'timestamp with time zone' and c.is_nullable = 'YES')::text || ' / 8' as detail,
         case when (select count(*) from t join information_schema.columns c on c.table_schema = 'public' and c.table_name = t.name
            and c.column_name = 'edited_at' and c.data_type = 'timestamp with time zone' and c.is_nullable = 'YES') = 8 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'each edited_by_user_id references user_profiles with ON DELETE SET NULL',
         (select count(*) from t join pg_constraint k on k.conrelid = ('public.' || t.name)::regclass and k.contype = 'f'
            and k.confrelid = 'public.user_profiles'::regclass and k.confdeltype = 'n'
            and pg_get_constraintdef(k.oid) like 'FOREIGN KEY (edited_by_user_id)%')::text || ' / 8',
         case when (select count(*) from t join pg_constraint k on k.conrelid = ('public.' || t.name)::regclass and k.contype = 'f'
            and k.confrelid = 'public.user_profiles'::regclass and k.confdeltype = 'n'
            and pg_get_constraintdef(k.oid) like 'FOREIGN KEY (edited_by_user_id)%') = 8 then 'PASS' else 'FAIL' end

  union all
  select 3, 'each edited_by_user_id has an index',
         (select count(*) from t join pg_indexes i on i.schemaname = 'public' and i.tablename = t.name
            and i.indexname = 'idx_' || t.name || '_edited_by')::text || ' / 8',
         case when (select count(*) from t join pg_indexes i on i.schemaname = 'public' and i.tablename = t.name
            and i.indexname = 'idx_' || t.name || '_edited_by') = 8 then 'PASS' else 'FAIL' end

  union all
  select 4, 'each table has the stamping trigger, enabled, before update',
         (select count(*) from t join pg_trigger g on g.tgrelid = ('public.' || t.name)::regclass and g.tgname = 'trg_stamp_log_edit' and g.tgenabled = 'O')::text || ' / 8',
         case when (select count(*) from t join pg_trigger g on g.tgrelid = ('public.' || t.name)::regclass and g.tgname = 'trg_stamp_log_edit'
                    and g.tgenabled = 'O' and pg_get_triggerdef(g.oid) ilike '%BEFORE UPDATE%') = 8 then 'PASS' else 'FAIL' end

  union all
  select 5, 'every log table still has RLS enabled and forced',
         (select count(*) from t join pg_class c on c.oid = ('public.' || t.name)::regclass and c.relrowsecurity and c.relforcerowsecurity)::text || ' / 8',
         case when (select count(*) from t join pg_class c on c.oid = ('public.' || t.name)::regclass and c.relrowsecurity and c.relforcerowsecurity) = 8 then 'PASS' else 'FAIL' end

  union all
  select 6, 'app_stamp_log_edit is SECURITY INVOKER, pins search_path and stamps the request identity',
         (select count(*) from fn)::text || ' / 1',
         case when (select count(*) from fn) = 1 and (select bool_and(not prosecdef and def ilike '%current_app_user_id()%'
                    and exists (select 1 from unnest(coalesce(proconfig, '{}')) c where replace(c, ' ', '') = 'search_path=public,pg_temp')) from fn)
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'pawpi_app may execute app_stamp_log_edit; PUBLIC may not',
         (select count(*) from fn)::text || ' / 1',
         case when (select count(*) from fn) = 1
                   and (select bool_and(has_function_privilege('pawpi_app', oid, 'execute')) from fn)
                   and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), '{}')) a where a.grantee = 0)
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
