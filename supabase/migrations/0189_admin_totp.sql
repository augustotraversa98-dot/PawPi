-- 0189_admin_totp.sql — second factor (authenticator-app code) for the admin console sign-in.
--
-- Why: the admin console can ban accounts, approve who owns a business and read account metadata. Until now a phished or
-- reused admin password was enough for all of it. See docs/admin-console-2fa.md and src/app/api/utils/adminTotp.js.
--
-- One row per admin who has started or finished enrolment:
--   secret_enc       the TOTP secret, AES-256-GCM encrypted by the app with ADMIN_TOTP_KEY ("enc:v1:..."). Never plain.
--   confirmed_at     null = enrolment started (QR shown) but no valid code typed yet; set = the second factor is active.
--   last_used_step   the 30-second step of the last accepted code: a code is never accepted twice (replay guard).
--   recovery_hashes  HMAC-SHA256 (keyed with ADMIN_TOTP_KEY) of the unused single-use recovery codes. Never the codes.
--
-- Access: owner-only RLS (the app stamps the admin's own identity for every query), no SECURITY DEFINER function, no
-- grant beyond pawpi_app's existing default DML. Nobody, other admins included, can read another admin's row through
-- the app. The emergency reset (lost phone and lost recovery codes) is a hand-run DELETE as `postgres` in the SQL editor,
-- documented in docs/admin-console-2fa.md.
--
-- Safe to apply before or after the code: the app treats the second factor as OFF until this table exists AND the
-- ADMIN_TOTP_KEY variable is set on Railway.

create table if not exists admin_totp (
  user_id          integer primary key references user_profiles(id) on delete cascade,
  secret_enc       text not null check (secret_enc like 'enc:v1:%' and length(secret_enc) <= 512),
  confirmed_at     timestamptz,
  last_used_step   bigint,
  recovery_hashes  text[] not null default '{}'::text[] check (cardinality(recovery_hashes) <= 20),
  created_at       timestamptz not null default now()
);

comment on table admin_totp is
  'Admin console second factor (0189). Encrypted TOTP secret + hashed recovery codes. Owner-only RLS; see docs/admin-console-2fa.md.';

alter table admin_totp enable row level security;
alter table admin_totp force  row level security;

drop policy if exists admin_totp_owner_all on admin_totp;
create policy admin_totp_owner_all on admin_totp
  for all
  using      (user_id = current_app_user_id())
  with check (user_id = current_app_user_id());

-- Never reachable through the Supabase Data API (the app connects only as pawpi_app).
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on table admin_totp from %I', r);
    end if;
  end loop;
end
$$;
revoke all on table admin_totp from public;
grant select, insert, update, delete on table admin_totp to pawpi_app;
