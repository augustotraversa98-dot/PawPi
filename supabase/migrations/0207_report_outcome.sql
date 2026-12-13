-- 0207_report_outcome.sql
-- Tell the person who reported something what the moderators decided, with the moderator's comment.
--
--   1. content_reports gains resolution_preset (a one-tap, predefined answer the app shows in the reporter's language),
--      resolution_note (an optional free-text comment), resolved_at and resolved_by_user_id. Additive, nullable: every
--      existing row and read path is unchanged.
--   2. notifications.type widens with 'report_resolved' (to the reporter) and 'content_removed' (to the author of
--      removed content; it never says who reported it). Additive; every old type still passes.
--   3. app_admin_open_report_ids(report_id): the OPEN reports on the same target as this one. The route reads them
--      BEFORE acting, because "Remove" closes every open report on the target (app_moderate_hide) and dismissing an
--      auto-hidden post dismisses its other not_a_pet reports (0185): every one of those reporters gets the outcome.
--   4. app_admin_record_report_outcome(ids, preset, note): stamps the preset + note + resolved_at/by on those reports once they are
--      closed, and returns who to notify (reporter, outcome, target, reason). Reports still open are left alone.
--   5. app_admin_report_resolutions(ids): the preset/note/resolved_at for the console's Actioned / Dismissed tabs
--      (app_admin_list_reports_v2 is not redefined: 0167 and 0195 read it).
--   6. app_admin_author_report_history(author_ids): per reported author, how often their content was reported and how
--      often a moderator removed it, so a first-timer can be told apart from a repeat rule breaker.
--   7. app_admin_report_target_author(report_id): who wrote the reported content, so they can be told it was removed.
--
-- All five functions are SECURITY DEFINER because a moderator must read and stamp OTHER users' reports (content_reports
-- RLS shows a reporter only their own rows). Each checks app_is_admin() first, pins search_path, and has EXECUTE
-- revoked from PUBLIC/anon/authenticated and granted to pawpi_app (CLAUDE.md rules 2-3).
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE / drop-if-exists). supabase/verify_0207.sql reads all PASS afterwards.

-- ── 1. content_reports outcome columns ────────────────────────────────────────
alter table content_reports add column if not exists resolution_preset text;
alter table content_reports add column if not exists resolution_note text;
alter table content_reports add column if not exists resolved_at timestamptz;
alter table content_reports add column if not exists resolved_by_user_id integer
  references user_profiles(id) on delete set null;
-- The predefined answers (the app and the push render them per language; keep in step with utils/reportOutcome.js).
alter table content_reports drop constraint if exists content_reports_resolution_preset_check;
alter table content_reports add constraint content_reports_resolution_preset_check check (
  resolution_preset is null or resolution_preset = any (array[
    'removed_not_a_pet','removed_against_rules','removed_spam','removed_repeat',
    'kept_pet_visible','kept_within_rules','kept_watching'
  ]::text[])
);
alter table content_reports drop constraint if exists content_reports_resolution_note_len;
alter table content_reports add constraint content_reports_resolution_note_len
  check (resolution_note is null or char_length(resolution_note) <= 1000);

-- ── 2. notification type ──────────────────────────────────────────────────────
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type = any (array[
    -- existing (through 0201)
    'paw','bark','follow','lost_alert','emergency_contact','food_recall','report_received',
    'booking_requested','booking_confirmed','booking_declined','booking_cancelled',
    'adoption_under_review','adoption_approved','adoption_declined',
    'walk_request_targeted','walk_request_broadcast','walk_request_accepted','walk_request_taken',
    'welcome','pack_invite','pack_accepted','boop','weekly_digest','winback',
    'biz_booking','biz_booking_change','biz_order','biz_message','biz_adoption_application',
    'biz_review','biz_payout','biz_post_engagement','biz_follow',
    'pet_share_invite','pet_share_accepted','pet_share_declined','pet_share_revoked','pet_share_left','pet_share_owner_deleted',
    'care_access_granted','care_access_revoked',
    'care_access_requested',
    'care_share_offered','care_share_accepted','care_share_declined',
    'booking_rescheduled',
    'care_plan_sent','care_plan_answered',
    'follow_request','follow_accepted',
    'booking_payment_expired',
    'booking_refunded',
    -- a moderator closed the reporter's report / removed the author's content (this migration)
    'report_resolved','content_removed'
  ]::text[]));

-- ── 3. open reports on the same target ─────────────────────────────────────────
create or replace function app_admin_open_report_ids(p_report_id integer)
returns setof integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_type text;
  v_target integer;
begin
  if not app_is_admin() then
    raise exception 'not authorized';
  end if;
  select target_type, target_id into v_type, v_target from content_reports where id = p_report_id;
  if v_type is null then
    return;
  end if;
  return query
    select r.id from content_reports r
    where r.target_type = v_type and r.target_id = v_target
      and r.status = 'open' and r.deleted_at is null;
end;
$$;
revoke execute on function app_admin_open_report_ids(integer) from public;
grant execute on function app_admin_open_report_ids(integer) to pawpi_app;

-- ── 4. stamp the outcome + return who to tell ──────────────────────────────────
create or replace function app_admin_record_report_outcome(p_report_ids integer[], p_preset text, p_note text)
returns table (
  report_id integer,
  reporter_user_id integer,
  status text,
  target_type text,
  target_id integer,
  reason text,
  resolution_preset text,
  resolution_note text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not app_is_admin() then
    raise exception 'not authorized';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    v_note := left(v_note, 1000);
  end if;
  return query
    update content_reports r
       set resolution_preset = nullif(btrim(coalesce(p_preset, '')), ''),
           resolution_note = v_note,
           resolved_at = now(),
           resolved_by_user_id = current_app_user_id(),
           updated_at = now()
     where r.id = any (coalesce(p_report_ids, '{}'::integer[]))
       and r.status <> 'open'
       and r.deleted_at is null
    returning r.id, r.reporter_user_id, r.status, r.target_type, r.target_id, r.reason,
              r.resolution_preset, r.resolution_note;
end;
$$;
revoke execute on function app_admin_record_report_outcome(integer[], text, text) from public;
grant execute on function app_admin_record_report_outcome(integer[], text, text) to pawpi_app;

-- ── 5. outcomes for the console list ───────────────────────────────────────────
create or replace function app_admin_report_resolutions(p_report_ids integer[])
returns table (report_id integer, resolution_preset text, resolution_note text, resolved_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if not app_is_admin() then
    raise exception 'not authorized';
  end if;
  return query
    select r.id, r.resolution_preset, r.resolution_note, r.resolved_at from content_reports r
    where r.id = any (coalesce(p_report_ids, '{}'::integer[]))
      and r.resolved_at is not null;
end;
$$;
revoke execute on function app_admin_report_resolutions(integer[]) from public;
grant execute on function app_admin_report_resolutions(integer[]) to pawpi_app;

-- ── 6. per-author report history ───────────────────────────────────────────────
-- The author of each reported item is resolved per target_type exactly like app_admin_list_reports_v2 (0116).
create or replace function app_admin_author_report_history(p_author_ids integer[])
returns table (
  author_id integer,
  reported_items integer,   -- distinct pieces of their content (or their profile) that were reported
  reports_total integer,    -- reports filed against them, all statuses
  removed_items integer,    -- distinct items a moderator removed (status 'actioned')
  last_removed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if not app_is_admin() then
    raise exception 'not authorized';
  end if;
  return query
    with resolved as (
      select r.id, r.target_type, r.target_id, r.status, r.updated_at, r.resolved_at,
        coalesce(
          case when r.target_type = 'user_profile'          then r.target_id end,
          case when r.target_type = 'post'                  then (select user_id          from posts                  where id = r.target_id) end,
          case when r.target_type = 'bark'                  then (select user_id          from post_barks             where id = r.target_id) end,
          case when r.target_type = 'forum_thread'          then (select author_user_id   from forum_threads          where id = r.target_id) end,
          case when r.target_type = 'forum_comment'         then (select author_user_id   from forum_comments         where id = r.target_id) end,
          case when r.target_type = 'dm_message'            then (select sender_user_id   from dm_messages            where id = r.target_id) end,
          case when r.target_type = 'provider_message'      then (select sender_user_id   from messages               where id = r.target_id) end,
          case when r.target_type = 'review'                then (select owner_user_id    from provider_reviews       where id = r.target_id) end,
          case when r.target_type = 'pet_profile'           then (select owner_user_id    from pets                   where id = r.target_id) end,
          case when r.target_type = 'event'                 then (select host_user_id     from events                 where id = r.target_id) end,
          case when r.target_type = 'social_walk'           then (select owner_user_id    from social_walks           where id = r.target_id) end,
          case when r.target_type = 'lost_report'           then (select owner_user_id    from lost_reports           where id = r.target_id) end,
          case when r.target_type = 'provider_post'         then (select author_user_id   from provider_posts         where id = r.target_id) end,
          case when r.target_type = 'provider_post_comment' then (select author_user_id   from provider_post_comments where id = r.target_id) end,
          case when r.target_type = 'adoption_listing'      then (
            select p.owner_user_profile_id
            from adoptable_listings al
            join providers p on p.id = al.provider_id
            where al.id = r.target_id
          ) end
        ) as author_id
      from content_reports r
      where r.deleted_at is null
    )
    select x.author_id,
           count(distinct (x.target_type, x.target_id))::integer,
           count(*)::integer,
           count(distinct (x.target_type, x.target_id)) filter (where x.status = 'actioned')::integer,
           max(coalesce(x.resolved_at, x.updated_at)) filter (where x.status = 'actioned')
    from resolved x
    where x.author_id = any (coalesce(p_author_ids, '{}'::integer[]))
    group by x.author_id;
end;
$$;
revoke execute on function app_admin_author_report_history(integer[]) from public;
grant execute on function app_admin_author_report_history(integer[]) to pawpi_app;

-- ── 7. the author of a report's content ────────────────────────────────────────
create or replace function app_admin_report_target_author(p_report_id integer)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_type text;
  v_target integer;
  v_author integer;
begin
  if not app_is_admin() then
    raise exception 'not authorized';
  end if;
  select target_type, target_id into v_type, v_target from content_reports where id = p_report_id;
  if v_type is null then
    return null;
  end if;
  select coalesce(
    case when v_type = 'user_profile'          then v_target end,
    case when v_type = 'post'                  then (select user_id          from posts                  where id = v_target) end,
    case when v_type = 'bark'                  then (select user_id          from post_barks             where id = v_target) end,
    case when v_type = 'forum_thread'          then (select author_user_id   from forum_threads          where id = v_target) end,
    case when v_type = 'forum_comment'         then (select author_user_id   from forum_comments         where id = v_target) end,
    case when v_type = 'dm_message'            then (select sender_user_id   from dm_messages            where id = v_target) end,
    case when v_type = 'provider_message'      then (select sender_user_id   from messages               where id = v_target) end,
    case when v_type = 'review'                then (select owner_user_id    from provider_reviews       where id = v_target) end,
    case when v_type = 'pet_profile'           then (select owner_user_id    from pets                   where id = v_target) end,
    case when v_type = 'event'                 then (select host_user_id     from events                 where id = v_target) end,
    case when v_type = 'social_walk'           then (select owner_user_id    from social_walks           where id = v_target) end,
    case when v_type = 'lost_report'           then (select owner_user_id    from lost_reports           where id = v_target) end,
    case when v_type = 'provider_post'         then (select author_user_id   from provider_posts         where id = v_target) end,
    case when v_type = 'provider_post_comment' then (select author_user_id   from provider_post_comments where id = v_target) end,
    case when v_type = 'adoption_listing'      then (
      select p.owner_user_profile_id
      from adoptable_listings al
      join providers p on p.id = al.provider_id
      where al.id = v_target
    ) end
  ) into v_author;
  return v_author;
end;
$$;
revoke execute on function app_admin_report_target_author(integer) from public;
grant execute on function app_admin_report_target_author(integer) to pawpi_app;

-- ── anon / authenticated (Supabase only) ──────────────────────────────────────
do $$
declare r text;
begin
  -- REVOKE ... FROM a role that does not exist is a hard error; the integration harness has no anon/authenticated.
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_open_report_ids(integer) from %I', r);
      execute format('revoke execute on function app_admin_record_report_outcome(integer[], text, text) from %I', r);
      execute format('revoke execute on function app_admin_report_resolutions(integer[]) from %I', r);
      execute format('revoke execute on function app_admin_author_report_history(integer[]) from %I', r);
      execute format('revoke execute on function app_admin_report_target_author(integer) from %I', r);
    end if;
  end loop;
end
$$;
