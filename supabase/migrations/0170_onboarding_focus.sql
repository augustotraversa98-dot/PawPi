-- 0170 — per-user onboarding focus (the "What's your focus?" step, PR #1001).
--
-- The Focus step lets a new owner pick any of four areas: health, tracking, social, training. Until now the pick only
-- lived in on-phone state, so nothing could be personalised from it later (home screen, push content). This stores it
-- on the owner's profile row. No feature reads it yet.
--
-- WHERE: user_profiles, next to the other per-owner preferences (timezone 0094, preferred_locale 0107, is_demo 0111).
-- It is one small array per owner, written once at onboarding, so a separate table would add a join and a second set
-- of policies for no gain.
--
-- RLS: user_profiles is one of the 5 auth/identity tables that are deliberately RLS-EXEMPT (0026 §1, documented in the
-- RLS_EXEMPT allowlist of test/integration/rls-gap-closure.integration.test.ts): every request reads it BEFORE
-- app.current_user_id exists, to translate the auth id into the owner id, so a current_app_user_id() policy would
-- lock the app out. That is unchanged here. As for timezone / preferred_locale, owner scoping of this column is done by
-- its only writer, PUT /api/user-profile/onboarding-focus, which updates WHERE auth_user_id = the session's user.
-- No grant is added: pawpi_app already holds DML on user_profiles (0019); anon / authenticated / PUBLIC get nothing.
--
-- VALUES: NULL = never answered (every existing owner, and anyone who skips the step). No backfill, no default.
-- A non-NULL value is a non-empty array of distinct option keys from the fixed set (CHECK below).
--
-- PURELY ADDITIVE and idempotent (add column if not exists; drop-if-exists + re-add the CHECK). Consumers degrade
-- cleanly before it is applied: the route answers 200 and saves nothing on undefined_column (42703).
-- Verify: supabase/verify_0170.sql (every row PASS). HAND-APPLIED after merge.

alter table user_profiles add column if not exists onboarding_focus text[];

alter table user_profiles drop constraint if exists user_profiles_onboarding_focus_check;
alter table user_profiles
  add constraint user_profiles_onboarding_focus_check
  check (
    onboarding_focus is null
    or (
      cardinality(onboarding_focus) between 1 and 4
      and onboarding_focus <@ array['health', 'tracking', 'social', 'training']::text[]
      and array_position(onboarding_focus, null) is null
    )
  );

comment on column user_profiles.onboarding_focus is
  'Onboarding "What''s your focus?" picks (health|tracking|social|training). NULL = not answered / skipped. Written only by PUT /api/user-profile/onboarding-focus.';
