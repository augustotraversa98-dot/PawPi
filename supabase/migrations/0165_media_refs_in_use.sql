-- 0165 — app_media_refs_in_use(): "which of these stored files does any row still use?"
--
-- WHY. Deleting an account (DELETE /api/account → delete_my_account() / app_delete_my_account(), 0062 + 0142) removes the
-- database rows but never touched Supabase Storage, so photos, videos and Vet Record files stayed stored. The API now
-- collects the caller's file references BEFORE the delete and erases the objects AFTER it commits, through the Storage API.
-- Some rows that reference those files deliberately SURVIVE the deletion (0142 and ON DELETE SET NULL):
--   • a member's posts and vet-record entries on someone else's dog (kept as "Former member"),
--   • a lost-dog sighting the person reported (reporter nulled, photo kept for the dog's owner),
--   • a walker's / sitter's session photos that stay with the business, chat attachments in threads that survive.
-- The app role cannot see those rows (FORCE RLS, and the caller no longer exists), so this DEFINER helper answers the one
-- question the API needs, across every owner: is each given object path still referenced by ANY row? A file is erased
-- only when the answer is "no". When in doubt the answer is "yes" (keep the file).
--
-- SHAPE. Input: object paths as the API derived them — public bucket `uploads/<uuid>.<ext>`, private bucket
-- `pets/<petId>/<uuid>.<ext>`. Output: the subset still in use. A path is "in use" when it appears as a SUBSTRING of any
-- stored reference (a full public URL, a bare private key, or anywhere inside a jsonb blob), so every way a reference is
-- written (URL, key, URL with a query string, signed URL) counts. Object names are random UUIDs, so a substring match is
-- exact in practice. Fail-safe rules: a NULL / blank / short (< 12 chars) / unexpected-shape path is reported as IN USE;
-- more than 5000 paths raises (the caller then keeps every file).
--
-- READ-ONLY: no writes, no schema change, no grant beyond the function itself. It leaks nothing useful: the caller must
-- already know a random-UUID object path to learn anything, and only pawpi_app may execute it.
--
-- ROLLBACK: `drop function if exists public.app_media_refs_in_use(text[]);` — the API then keeps every file (it treats a
-- missing function as "everything in use") and account deletion keeps working exactly as before.

create or replace function public.app_media_refs_in_use(p_paths text[])
returns text[]
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_in_use text[];
begin
  if p_paths is null or cardinality(p_paths) = 0 then
    return '{}';
  end if;
  if cardinality(p_paths) > 5000 then
    raise exception 'app_media_refs_in_use: too many paths (%)', cardinality(p_paths);
  end if;

  with paths as (
    select distinct p from unnest(p_paths) as p
  ),
  refs as materialized (
    -- Every column that can hold an uploaded file (public URL or private key). Keep in step with
    -- anything/apps/web/src/app/api/utils/accountMedia.js (the collection query). A column missing here can only make the
    -- API erase a file a surviving row still shows; a column missing there only leaves a file stored.
    select avatar_url as r from user_profiles where avatar_url is not null
    union all select image from auth_users where image is not null
    union all select avatar_url from pets where avatar_url is not null
    union all select image_url from posts where image_url is not null
    union all select video_url from posts where video_url is not null
    union all select video_thumbnail_url from posts where video_thumbnail_url is not null
    union all select image_url from health_photo_checks where image_url is not null
    union all select photo_url from health_poo_logs where photo_url is not null
    union all select photo_url from health_vomit_logs where photo_url is not null
    union all select photo_url from health_weight_logs where photo_url is not null
    union all select image_url from health_wellness_logs where image_url is not null
    union all select areas::text from health_general_checks where areas is not null
    union all select photo_check_details::text from routines where photo_check_details is not null
    union all select file_url from vet_documents where file_url is not null
    union all select attachment_url from messages where attachment_url is not null
    union all select image_url from dm_messages where image_url is not null
    union all select unnest(image_urls) from forum_threads where image_urls is not null
    union all select cover_image_url from events where cover_image_url is not null
    union all select photo_url from lost_sightings where photo_url is not null
    union all select unnest(before_urls) from groom_sessions where before_urls is not null
    union all select unnest(after_urls) from groom_sessions where after_urls is not null
    union all select unnest(photo_urls) from walk_sessions where photo_urls is not null
    union all select unnest(photo_urls) from report_cards where photo_urls is not null
    union all select unnest(photo_urls) from sitting_visits where photo_urls is not null
    union all select unnest(video_urls) from sitting_visits where video_urls is not null
    union all select unnest(video_lesson_urls) from training_programs where video_lesson_urls is not null
    union all select unnest(video_lesson_urls) from training_progress where video_lesson_urls is not null
    union all select unnest(image_urls) from shop_products where image_urls is not null
    union all select unnest(photo_urls) from adoptable_listings where photo_urls is not null
    union all select video_url from adoptable_listings where video_url is not null
    union all select logo_url from providers where logo_url is not null
    union all select cover_image_url from providers where cover_image_url is not null
    union all select unnest(image_urls) from provider_posts where image_urls is not null
    union all select video_url from provider_posts where video_url is not null
    union all select video_thumbnail_url from provider_posts where video_thumbnail_url is not null
    union all select unnest(image_urls) from provider_services where image_urls is not null
    union all select documents::text from insurance_policies where documents is not null
  )
  select coalesce(array_agg(p.p), '{}')
    into v_in_use
    from paths p
   where p.p is null
      or length(btrim(p.p)) < 12
      or p.p !~ '^(uploads/|pets/[0-9]+/)[A-Za-z0-9._-]+$'
      or exists (select 1 from refs where strpos(refs.r, p.p) > 0);

  return v_in_use;
end
$$;

revoke execute on function public.app_media_refs_in_use(text[]) from public;
do $$
declare r text;
begin
  -- REVOKE ... FROM a role that does not exist is a hard error; the integration harness has no anon/authenticated.
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function public.app_media_refs_in_use(text[]) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function public.app_media_refs_in_use(text[]) to pawpi_app;
