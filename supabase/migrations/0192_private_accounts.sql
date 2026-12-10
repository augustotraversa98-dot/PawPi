-- 0191_private_accounts.sql — private accounts with follow requests (owner decision 2026-12-10).
--
-- Settings → Privacy & data → "Account privacy" used to read "Public" and could not be changed. This makes it real:
--
--   PUBLIC  (the default, unchanged behaviour): any signed-in person sees the owner's pets' moments, followers and following.
--   PRIVATE: someone who does not follow sees no moments (images, captions, paws, barks), no followers / following lists.
--            To follow they send a request; the owner (or a family member of the dog) accepts or declines it from the bell.
--            Breed, age, species and the other pet details are withheld by the API (the pets row itself stays readable to
--            the server because comments, notifications and search join it for the name and avatar).
--   EITHER WAY: health data (logs, clinical history, routines, vet records, documents…) is never visible to a follower or
--            anyone else. Those tables are owner / grant scoped (0022, 0049 …) and this migration does not touch them;
--            test/integration/private-accounts.integration.test.ts proves an approved follower still reads zero rows there.
--
-- What changes:
--   1. user_profiles.is_private boolean not null default false.
--   2. pet_follow_requests: a pending request from one pet (the requester's dog) to a private owner's pet. RLS: either side
--      reads it; the requester side creates (only towards a private owner) and cancels; the target side declines (delete).
--   3. Helpers (SECURITY DEFINER, pinned search_path, EXECUTE only for pawpi_app):
--        app_user_manages_pet(pet)    the signed-in person owns the pet or is active, unexpired family of it.
--        app_pet_owner_private(pet)   the pet's owner has a private account.
--        app_can_view_pet(pet)        the signed-in person may see the pet's social content: public owner, or they own /
--                                     care for it, or one of the pets they manage follows it, or they are an admin.
--        app_accept_follow_request(id)  the target side turns a request into a follow; returns the requester's user id.
--        app_set_account_private(bool)  sets the caller's flag; going public accepts every pending request towards them.
--   4. RLS: posts, post_paws, post_barks and pet_follows reads now go through app_can_view_pet (a private dog's content
--      vanishes for non-followers at the database, not only in the app). Writes are unchanged.
--   5. A trigger stops a role that is subject to RLS (pawpi_app) from inserting a follow straight onto a private owner's
--      pet: the only way in is app_accept_follow_request. (Not a policy, so 0161's verify keeps its exact rule list.)
--   6. notifications_type_check gains follow_request and follow_accepted.
--
-- ADDITIVE and IDEMPOTENT. Every account starts public, so nothing anyone sees changes until an owner turns it on.
-- HAND-APPLIED through the approval-gated "DB migration" workflow, then supabase/verify_0191.sql (every row PASS).
-- Until it is applied the API treats every account as public and the app shows the old read-only row.

-- ── 1. the flag ───────────────────────────────────────────────────────────────────────────────────────────────────
alter table user_profiles add column if not exists is_private boolean not null default false;

-- ── 2. helpers ────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function app_user_manages_pet(p_pet_id integer)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select current_app_user_id() is not null and exists (
    select 1 from pets p
    where p.id = p_pet_id
      and (
        p.owner_user_id = current_app_user_id()
        or exists (
          select 1 from pet_caregivers g
          where g.pet_id = p.id
            and g.grantee_user_id = current_app_user_id()
            and g.role = 'family'
            and g.status = 'active'
            and (g.expires_at is null or g.expires_at > now())
        )
      )
  )
$$;

create or replace function app_pet_owner_private(p_pet_id integer)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select u.is_private
    from pets p join user_profiles u on u.id = p.owner_user_id
    where p.id = p_pet_id
  ), false)
$$;

-- Who may see a pet's social content (moments, paws, barks, followers / following, details).
-- Public owner → anyone signed in. Private owner → the owner, anyone with an active grant on the dog (family or
-- caregiver), anyone who manages a pet that follows it (an accepted request), and admins (moderation).
create or replace function app_can_view_pet(p_pet_id integer)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select current_app_user_id() is not null and exists (
    select 1
    from pets p
    join user_profiles u on u.id = p.owner_user_id
    where p.id = p_pet_id
      and (
        u.is_private is not true
        or p.owner_user_id = current_app_user_id()
        or exists (
          select 1 from pet_caregivers g
          where g.pet_id = p.id
            and g.grantee_user_id = current_app_user_id()
            and g.status = 'active'
            and (g.expires_at is null or g.expires_at > now())
        )
        or exists (
          select 1
          from pet_follows f
          join pets fp on fp.id = f.follower_pet_id
          where f.followed_pet_id = p.id
            and (
              fp.owner_user_id = current_app_user_id()
              or exists (
                select 1 from pet_caregivers fg
                where fg.pet_id = fp.id
                  and fg.grantee_user_id = current_app_user_id()
                  and fg.role = 'family'
                  and fg.status = 'active'
                  and (fg.expires_at is null or fg.expires_at > now())
              )
            )
        )
        or exists (
          select 1 from user_profiles me
          where me.id = current_app_user_id() and (me.role = 'admin' or me.is_admin = true)
        )
      )
  )
$$;

-- ── 3. follow requests ────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists pet_follow_requests (
  id                 integer generated by default as identity primary key,
  requester_pet_id   integer not null references pets(id) on delete cascade,
  target_pet_id      integer not null references pets(id) on delete cascade,
  requester_user_id  integer not null references user_profiles(id) on delete cascade,
  created_at         timestamptz not null default now(),
  constraint pet_follow_requests_pair_key unique (requester_pet_id, target_pet_id),
  constraint pet_follow_requests_no_self check (requester_pet_id <> target_pet_id)
);

create index if not exists idx_pet_follow_requests_target on pet_follow_requests (target_pet_id, created_at desc);
create index if not exists idx_pet_follow_requests_requester_user on pet_follow_requests (requester_user_id);

alter table pet_follow_requests enable row level security;
alter table pet_follow_requests force  row level security;

-- Both sides read: the requester (to show "Requested") and the target's owner / family (to answer it).
drop policy if exists pet_follow_requests_select on pet_follow_requests;
create policy pet_follow_requests_select on pet_follow_requests
  for select
  using (app_user_manages_pet(requester_pet_id) or app_user_manages_pet(target_pet_id));

-- Only the requester side creates, in their own name, and only towards a private owner (a public one is followed directly).
drop policy if exists pet_follow_requests_insert on pet_follow_requests;
create policy pet_follow_requests_insert on pet_follow_requests
  for insert
  with check (
    requester_user_id = current_app_user_id()
    and app_user_manages_pet(requester_pet_id)
    and app_pet_owner_private(target_pet_id)
  );

-- Either side removes it: the requester cancels, the target declines. Accepting goes through app_accept_follow_request.
drop policy if exists pet_follow_requests_delete on pet_follow_requests;
create policy pet_follow_requests_delete on pet_follow_requests
  for delete
  using (app_user_manages_pet(requester_pet_id) or app_user_manages_pet(target_pet_id));

-- Accept: only the target side. Turns the request into a follow and removes it. Returns the requester's user id (for the
-- "accepted" notification), or null when there is no such request the caller may answer.
create or replace function app_accept_follow_request(p_request_id integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r pet_follow_requests%rowtype;
begin
  select * into r from pet_follow_requests where id = p_request_id;
  if not found or not app_user_manages_pet(r.target_pet_id) then
    return null;
  end if;
  insert into pet_follows (follower_pet_id, followed_pet_id)
  values (r.requester_pet_id, r.target_pet_id)
  on conflict (follower_pet_id, followed_pet_id) do nothing;
  delete from pet_follow_requests where id = r.id;
  return r.requester_user_id;
end;
$$;

-- Set the caller's own account privacy. Going public accepts every pending request towards their pets (nothing is
-- left waiting on a switch that no longer exists). Returns how many requests were accepted that way.
create or replace function app_set_account_private(p_private boolean)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me integer := current_app_user_id();
  v_accepted integer := 0;
begin
  if v_me is null or p_private is null then
    raise exception 'no identity' using errcode = '42501';
  end if;
  update user_profiles set is_private = p_private where id = v_me;
  if not p_private then
    with moved as (
      delete from pet_follow_requests r
      using pets p
      where p.id = r.target_pet_id and p.owner_user_id = v_me
      returning r.requester_pet_id, r.target_pet_id
    ), ins as (
      insert into pet_follows (follower_pet_id, followed_pet_id)
      select requester_pet_id, target_pet_id from moved
      on conflict (follower_pet_id, followed_pet_id) do nothing
      returning 1
    )
    select count(*)::int into v_accepted from moved;
  end if;
  return v_accepted;
end;
$$;

-- ── 4. read policies: a private owner's social content only for those allowed ──────────────────────────────────
drop policy if exists posts_authed_read on posts;
create policy posts_authed_read on posts
  for select
  using (current_app_user_id() is not null and app_can_view_pet(pet_id));

-- Paws and barks are read only for a moment the caller can see (the subquery runs under posts' RLS).
drop policy if exists post_paws_authed_read on post_paws;
create policy post_paws_authed_read on post_paws
  for select
  using (current_app_user_id() is not null and exists (select 1 from posts po where po.id = post_paws.post_id));

drop policy if exists post_barks_authed_read on post_barks;
create policy post_barks_authed_read on post_barks
  for select
  using (current_app_user_id() is not null and exists (select 1 from posts po where po.id = post_barks.post_id));

-- A follow row is visible when the caller may see both dogs, or manages either one (an owner always sees who follows
-- their dog and whom it follows).
drop policy if exists pet_follows_authed_read on pet_follows;
create policy pet_follows_authed_read on pet_follows
  for select
  using (
    current_app_user_id() is not null
    and (
      (app_can_view_pet(followed_pet_id) and app_can_view_pet(follower_pet_id))
      or app_user_manages_pet(followed_pet_id)
      or app_user_manages_pet(follower_pet_id)
    )
  );

-- ── 5. no direct follow onto a private owner's pet ───────────────────────────────────────────────────────────────
create or replace function app_guard_private_follow()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Roles that bypass row security (the migration owner, app_accept_follow_request / app_set_account_private running as
  -- their owner) may insert; the app's own role may not follow a private owner's dog without an accepted request.
  if exists (select 1 from pg_roles where rolname = current_user and not rolsuper and not rolbypassrls)
     and app_pet_owner_private(new.followed_pet_id)
     and not app_user_manages_pet(new.followed_pet_id) then
    raise exception 'this account is private: send a follow request' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists pet_follows_private_guard on pet_follows;
create trigger pet_follows_private_guard
  before insert on pet_follows
  for each row execute function app_guard_private_follow();

-- ── 6. notification types ────────────────────────────────────────────────────────────────────────────────────────
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type = any (array[
    -- existing (through 0177)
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
    -- someone asked to follow a private owner's dog; the owner accepted (this migration)
    'follow_request','follow_accepted'
  ]::text[]));

-- ── 7. EXECUTE: pawpi_app only (Postgres grants new functions to PUBLIC) ─────────────────────────────────────────
do $$
declare
  f text;
  r text;
begin
  foreach f in array array[
    'app_user_manages_pet(integer)',
    'app_pet_owner_private(integer)',
    'app_can_view_pet(integer)',
    'app_accept_follow_request(integer)',
    'app_set_account_private(boolean)',
    'app_guard_private_follow()'
  ] loop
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
