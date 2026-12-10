-- Verification for migration 0192 (private accounts with follow requests). Run AFTER applying 0192 (the approval-gated
-- "DB migration" workflow does this itself). EVERY row should read PASS. Read-only (catalog queries only).
with
fn as (
  select p.proname, p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') as cfg, p.prosrc,
         r.rolsuper or r.rolbypassrls as owner_bypasses_rls,
         has_function_privilege('pawpi_app', p.oid, 'EXECUTE') as app_exec,
         has_function_privilege('public', p.oid, 'EXECUTE') as public_exec
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  join pg_roles r on r.oid = p.proowner
  where p.proname in ('app_user_manages_pet', 'app_pet_owner_private', 'app_can_view_pet',
                      'app_accept_follow_request', 'app_set_account_private', 'app_guard_private_follow')
),
pol as (
  select tablename, policyname, cmd, coalesce(qual, '') as qual, coalesce(with_check, '') as with_check
  from pg_policies where schemaname = 'public'
),
checks as (
  select 1 as ord, 'user_profiles.is_private exists, boolean, not null, default false' as check_name,
         coalesce((select data_type || ' nullable=' || is_nullable || ' default=' || coalesce(column_default, '-')
                   from information_schema.columns
                   where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'is_private'), '(missing)') as detail,
         case when exists (select 1 from information_schema.columns
                           where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'is_private'
                             and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false')
              then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'pet_follow_requests exists with row security enabled and forced',
         coalesce((select 'rls=' || relrowsecurity || ' force=' || relforcerowsecurity from pg_class
                   where oid = to_regclass('public.pet_follow_requests')), '(missing)'),
         case when exists (select 1 from pg_class where oid = to_regclass('public.pet_follow_requests')
                             and relrowsecurity and relforcerowsecurity)
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'pet_follow_requests has exactly the select, insert and delete rules',
         coalesce((select string_agg(policyname || ':' || cmd, ' ' order by policyname) from pol where tablename = 'pet_follow_requests'), '(none)'),
         case when (select string_agg(policyname || ':' || cmd, ' ' order by policyname) from pol where tablename = 'pet_follow_requests') =
                   'pet_follow_requests_delete:DELETE pet_follow_requests_insert:INSERT pet_follow_requests_select:SELECT'
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'the five helpers are SECURITY DEFINER with a pinned search_path, owned by a role that bypasses row security',
         coalesce((select string_agg(proname || ' definer=' || prosecdef || ' bypass=' || owner_bypasses_rls, '; ' order by proname)
                   from fn where proname <> 'app_guard_private_follow'), '(missing)'),
         case when (select count(*) from fn where proname <> 'app_guard_private_follow'
                      and prosecdef and cfg like 'search_path=%pg_temp%' and owner_bypasses_rls) = 5
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'all six functions are executable by pawpi_app and not by PUBLIC',
         coalesce((select string_agg(proname || ' app=' || app_exec || ' public=' || public_exec, '; ' order by proname) from fn), '(missing)'),
         case when (select count(*) from fn where app_exec and not public_exec) = 6 then 'PASS' else 'FAIL' end

  union all
  select 6, 'moments, paws, barks and follows are read through app_can_view_pet',
         coalesce((select string_agg(tablename || '.' || policyname, ' ' order by tablename) from pol
                   where policyname in ('posts_authed_read', 'post_paws_authed_read', 'post_barks_authed_read', 'pet_follows_authed_read')), '(none)'),
         case when exists (select 1 from pol where tablename = 'posts' and policyname = 'posts_authed_read' and cmd = 'SELECT'
                             and qual like '%app_can_view_pet(pet_id)%')
               and exists (select 1 from pol where tablename = 'post_paws' and policyname = 'post_paws_authed_read' and cmd = 'SELECT'
                             and qual like '%FROM posts po%')
               and exists (select 1 from pol where tablename = 'post_barks' and policyname = 'post_barks_authed_read' and cmd = 'SELECT'
                             and qual like '%FROM posts po%')
               and exists (select 1 from pol where tablename = 'pet_follows' and policyname = 'pet_follows_authed_read' and cmd = 'SELECT'
                             and qual like '%app_can_view_pet(followed_pet_id)%' and qual like '%app_user_manages_pet(follower_pet_id)%')
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'a direct follow onto a private owner''s pet is refused by a trigger',
         coalesce((select tgname || ' enabled=' || tgenabled::text from pg_trigger
                   where tgrelid = to_regclass('public.pet_follows') and tgname = 'pet_follows_private_guard'), '(missing)'),
         case when exists (select 1 from pg_trigger where tgrelid = to_regclass('public.pet_follows')
                             and tgname = 'pet_follows_private_guard' and tgenabled = 'O')
              then 'PASS' else 'FAIL' end

  union all
  select 8, 'notifications accept follow_request and follow_accepted',
         coalesce((select left(pg_get_constraintdef(oid), 80) from pg_constraint
                   where conrelid = to_regclass('public.notifications') and conname = 'notifications_type_check'), '(missing)'),
         case when exists (select 1 from pg_constraint where conrelid = to_regclass('public.notifications')
                             and conname = 'notifications_type_check'
                             and pg_get_constraintdef(oid) like '%follow_request%'
                             and pg_get_constraintdef(oid) like '%follow_accepted%'
                             and pg_get_constraintdef(oid) like '%care_plan_answered%')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
