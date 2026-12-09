-- 0172_password_reset_token_check.sql
-- HUMAN-APPLIED (schema: one new function). NOT applied to any live database by the PR.
--
-- WHY. The emailed reset link says it "works once and expires in 30 minutes". The server already
-- enforces both (app_consume_password_reset_token, 0069, rejects used or expired tokens), but the
-- /account/reset-password page only learned that AFTER the user typed a new password twice and hit
-- Save. Opening an old link looked like it still worked. This adds a read-only check so the page can
-- show "this link has expired" as soon as it opens.
--
-- WHAT. app_check_password_reset_token(token_hash) → boolean: true only for an UNUSED, UNEXPIRED
-- token. It reads nothing else, writes nothing, and returns no account data. Same predicate as the
-- consume helper, so the page and the submit can never disagree.
--
-- SECURITY DEFINER because password_reset_tokens is FORCE RLS with no non-admin read path (0069):
-- a logged-out caller cannot see the row any other way. search_path pinned; EXECUTE revoked from
-- PUBLIC/anon/authenticated and granted to pawpi_app only (TEMPLATE §2). The input is a sha256 hash
-- of a 256-bit random token, so this is no more of an oracle than the submit route already is.
--
-- SAFE TO RE-RUN (create or replace). REVERSIBLE: drop function app_check_password_reset_token(text).
-- Until this is applied the page simply skips the check and behaves as before (the route answers
-- "unknown" on any DB error, and the page then shows the form).
-- Verify: supabase/verify_0172.sql (every row PASS).

create or replace function app_check_password_reset_token(p_token_hash text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(p_token_hash is not null and exists (
    select 1
    from password_reset_tokens
    where token_hash = p_token_hash
      and used_at is null
      and expires_at > now()
  ), false)
$$;

revoke execute on function app_check_password_reset_token(text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_check_password_reset_token(text) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_check_password_reset_token(text) to pawpi_app;
