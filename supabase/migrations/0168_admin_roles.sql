-- 0168_admin_roles.sql — admin console roles: owner / moderator / support (design: docs/admin-console-roles.md).
--
--   • user_profiles.admin_role: null | 'owner' | 'moderator' | 'support'.
--   • app_is_admin() keeps its meaning ("may use the console at all") and is now also true for anyone with an admin_role.
--     Nobody loses access: an existing admin (is_admin / role = 'admin') without an admin_role counts as 'owner'.
--   • app_admin_role(): the caller's effective role, or null.
--   • app_admin_can(permission): the role → permission table, written once here. The API checks it on every admin route.
--   • The audit log (0166) becomes readable by owners only (app_admin_can('audit.read')).
--   • Report alerts (app_admin_recipients, 0114) also go to moderators; support does not get them; the directory's
--     system account (2147000001) no longer gets them.
--
-- user_profiles is one of the RLS-exempt identity tables (rls-gap-closure test): no policy changes there.
-- Every function: SECURITY DEFINER (each reads the caller's own user_profiles row, which is readable anyway, but they are
-- used inside RLS policies and other DEFINER functions, like app_is_admin()), search_path pinned, EXECUTE revoked from
-- PUBLIC / anon / authenticated and granted to pawpi_app.
--
-- HAND-APPLIED: paste into the Supabase SQL editor after merge, then run supabase/verify_0168.sql (every row PASS).
-- Before it is applied the app treats every admin as an owner (today's behaviour).

alter table user_profiles add column if not exists admin_role text;
alter table user_profiles drop constraint if exists user_profiles_admin_role_chk;
alter table user_profiles add constraint user_profiles_admin_role_chk
  check (admin_role is null or admin_role in ('owner', 'moderator', 'support'));

comment on column user_profiles.admin_role is
  'Admin console role (0168): owner | moderator | support. Null = no role (a legacy is_admin / role=admin account counts '
  'as owner). Set by hand in the SQL editor; see docs/admin-console-roles.md.';

-- ── app_is_admin(): also true for an admin_role ─────────────────────────────────
create or replace function app_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from user_profiles
    where id = current_app_user_id()
      and (role = 'admin' or is_admin = true or admin_role is not null)
  )
$$;

-- ── app_admin_role() ───────────────────────────────────────────────────────────
create or replace function app_admin_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
           when up.admin_role is not null then up.admin_role
           when up.role = 'admin' or up.is_admin = true then 'owner'
         end
  from user_profiles up
  where up.id = current_app_user_id()
$$;

-- ── app_admin_can(permission) ──────────────────────────────────────────────────
create or replace function app_admin_can(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    case app_admin_role()
      when 'owner' then p_permission = any (array[
        'overview.read', 'users.read', 'reports.read', 'reports.act', 'claims.read', 'claims.decide', 'audit.read'])
      when 'moderator' then p_permission = any (array['overview.read', 'users.read', 'reports.read', 'reports.act'])
      when 'support' then p_permission = any (array['overview.read', 'users.read', 'claims.read', 'claims.decide'])
    end,
    false)
$$;

-- ── the audit log: owners read ─────────────────────────────────────────────────
drop policy if exists admin_audit_log_admin_read on admin_audit_log;
create policy admin_audit_log_admin_read on admin_audit_log
  for select
  using (app_admin_can('audit.read'));

-- ── report alerts: owners and moderators ───────────────────────────────────────
-- Never the directory's system account (2147000001, 0124): it carries role = 'admin' only to own unclaimed listings,
-- cannot sign in, and its address (@pawpi.system) has no inbox. Before 0168 every report alert also went to it.
create or replace function app_admin_recipients()
returns table (user_id integer, email text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.id, a.email
  from user_profiles p
  left join auth_users a on a.id = p.auth_user_id
  where (p.role = 'admin' or p.is_admin = true or p.admin_role in ('owner', 'moderator'))
    and p.banned_at is null
    and p.id <> 2147000001
$$;

-- ── privileges: closed to PUBLIC / anon / authenticated, open to pawpi_app ─────
do $$
declare
  f text;
  r text;
begin
  foreach f in array array['app_is_admin()', 'app_admin_role()', 'app_admin_can(text)', 'app_admin_recipients()'] loop
    execute format('revoke execute on function %s from public', f);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %I', f, r);
      end if;
    end loop;
    execute format('grant execute on function %s to pawpi_app', f);
  end loop;
end
$$;
