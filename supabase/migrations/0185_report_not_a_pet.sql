-- 0185_report_not_a_pet.sql
-- "This isn't a pet" report reason for pet owners' feed posts (incl. the daily photo/video carousel posts,
-- which are ordinary `posts` rows since 0181), plus an automatic safety net:
--
--   1. content_reports.reason widens with 'not_a_pet' (additive; every old value still passes).
--   2. posts.auto_hidden_at — set when the community hid a post, NULL when a moderator (or nobody) did.
--      hidden_at stays the one "is it hidden?" column every read path already filters on.
--   3. AFTER INSERT trigger on content_reports: once AUTO_HIDE_THRESHOLD (3) DISTINCT people other than the
--      author hold an OPEN 'not_a_pet' report on the same live post, the post is hidden (hidden_at +
--      auto_hidden_at = now()). The reports stay OPEN, so the post still sits in the moderation queue:
--      "Remove content" keeps it hidden for good (app_moderate_hide flips the reports to 'actioned').
--   4. AFTER UPDATE OF status trigger on content_reports: when a moderator DISMISSES a report on a post that
--      the community auto-hid, the moderator has judged it fine, so the post comes back (hidden_at and
--      auto_hidden_at cleared) and the other open 'not_a_pet' reports on it are dismissed too, so the same
--      reports can't re-hide it. A post a moderator removed is never touched: a report flipping to
--      'actioned' (what "Remove content" does) clears auto_hidden_at and leaves the post hidden.
--
-- No existing function is redefined: app_moderate_hide / app_admin_action_report / the report + block
-- routes behave exactly as before (the Google Play child-safety page relies on them).
--
-- Both trigger functions are SECURITY DEFINER because they must count OTHER users' reports (content_reports
-- RLS shows a reporter only their own rows) and write posts.hidden_at (no owner path writes it). Pinned
-- search_path, EXECUTE revoked from PUBLIC/anon/authenticated and granted to pawpi_app (CLAUDE.md rules 2-3).
-- Human-applied via the approval-gated DB workflow; supabase/verify_0185.sql reads all PASS afterwards.
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE / drop-if-exists).

-- ── 1. reason CHECK — additive widen ──────────────────────────────────────────
alter table content_reports drop constraint if exists content_reports_reason_check;
alter table content_reports add constraint content_reports_reason_check check (
  reason is null or reason = any (array[
    'spam','harassment','hate','sexual','violence','other','not_a_pet'
  ]::text[])
);

-- ── 2. posts.auto_hidden_at ───────────────────────────────────────────────────
alter table posts add column if not exists auto_hidden_at timestamptz;

-- Counting distinct open not_a_pet reporters per post on every insert: keep it an index lookup.
create index if not exists idx_content_reports_open_not_a_pet
  on content_reports (target_type, target_id)
  where reason = 'not_a_pet' and status = 'open' and deleted_at is null;

-- ── 3. auto-hide after 3 distinct reporters ─────────────────────────────────────
create or replace function app_report_not_a_pet_auto_hide()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_author integer;
  v_reporters integer;
begin
  if new.target_type <> 'post' or new.reason is distinct from 'not_a_pet'
     or new.status <> 'open' or new.deleted_at is not null then
    return null;
  end if;

  -- Only a live, visible post. FOR UPDATE serialises concurrent reports on the same post.
  select user_id into v_author
  from posts
  where id = new.target_id and hidden_at is null
  for update;
  if not found then
    return null;
  end if;

  select count(distinct r.reporter_user_id) into v_reporters
  from content_reports r
  where r.target_type = 'post'
    and r.target_id = new.target_id
    and r.reason = 'not_a_pet'
    and r.status = 'open'
    and r.deleted_at is null
    and r.reporter_user_id is distinct from v_author;

  if v_reporters >= 3 then  -- AUTO_HIDE_THRESHOLD
    update posts set hidden_at = now(), auto_hidden_at = now() where id = new.target_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_content_reports_not_a_pet_auto_hide on content_reports;
create trigger trg_content_reports_not_a_pet_auto_hide
  after insert on content_reports
  for each row execute function app_report_not_a_pet_auto_hide();

-- ── 4. a moderator's Dismiss brings an auto-hidden post back ─────────────────────
create or replace function app_report_not_a_pet_restore()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_restored integer;
begin
  if new.target_type <> 'post' or new.status = old.status then
    return null;
  end if;

  -- "Remove content" (app_moderate_hide flips the post's open reports to 'actioned'): the moderator
  -- confirmed the hide, so it is no longer the community's. Clearing auto_hidden_at means a later
  -- Dismiss of some other report on this post can never bring it back.
  if new.status = 'actioned' then
    update posts set auto_hidden_at = null where id = new.target_id and auto_hidden_at is not null;
    return null;
  end if;

  if new.status <> 'dismissed' then
    return null;
  end if;

  update posts set hidden_at = null, auto_hidden_at = null
  where id = new.target_id and auto_hidden_at is not null;
  get diagnostics v_restored = row_count;

  if v_restored > 0 then
    -- The moderator judged the post fine: close the remaining open not_a_pet reports so the same
    -- reports can't hide it again. (Their own UPDATE re-enters this trigger, but auto_hidden_at is
    -- already NULL, so it restores nothing and stops.)
    update content_reports set status = 'dismissed', updated_at = now()
    where target_type = 'post' and target_id = new.target_id
      and reason = 'not_a_pet' and status = 'open' and id <> new.id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_content_reports_not_a_pet_restore on content_reports;
create trigger trg_content_reports_not_a_pet_restore
  after update of status on content_reports
  for each row execute function app_report_not_a_pet_restore();

-- ── 5. EXECUTE: never PUBLIC / anon / authenticated; pawpi_app only ──────────────
revoke execute on function app_report_not_a_pet_auto_hide() from public;
revoke execute on function app_report_not_a_pet_restore() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_report_not_a_pet_auto_hide() from %I', r);
      execute format('revoke execute on function app_report_not_a_pet_restore() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_report_not_a_pet_auto_hide() to pawpi_app;
grant execute on function app_report_not_a_pet_restore() to pawpi_app;
