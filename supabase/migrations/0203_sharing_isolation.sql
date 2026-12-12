-- 0203_sharing_isolation.sql
-- Pet sharing must be strictly PER PET and never transitive. Audit 2026-12-12 (Juan / Ines / Catalina scenario: Juan owns
-- Phoebe and shares it with Ines; Ines owns Buddy and shares it with Catalina; Catalina also owns P2 and Peachy). The core
-- gates (app_owns_pet / app_user_has_pet_access / app_user_has_pet_family, 0049) are correct; this closes the four places
-- where access could spread beyond the one shared pet, or survive a revoke.
--
--  1. PRIVATE-ACCOUNT FOLLOW LOOPHOLE (the one transitive leak). 0192's app_guard_private_follow let a FAMILY member of a
--     private owner's pet follow it directly (no request). Ines (family of Phoebe) could make Buddy follow Phoebe without Juan's
--     approval, and app_can_view_pet then let everyone who manages Buddy, i.e. Catalina, read Phoebe's moments, paws, barks and
--     follow lists. The follow also survived a revoke. Fix:
--       a. the guard exempts only the OWNER of the followed pet (an owner's own dogs following each other); a family member asks
--          like anyone else and the owner approves;
--       b. app_accept_follow_request refuses to let someone approve a request from a pet they manage themselves (no
--          self-approval through family access);
--       c. when a grant stops being active (revoked / left / declined / expired by status), the grantee's own pets stop
--          following that pet if its owner is private, so the revoke removes social access too.
--  2. pet_care_days / pet_streaks (0094 + 0102): the own-row policy had no pet check (anyone could plant a row for any pet) and
--     the grantee policy's WITH CHECK let a grantee re-stamp a row to themselves, keeping it after a revoke. Now the own-row
--     policy needs app_owns_pet and the grantee policy anchors owner_user_id to the pet's owner (what the care-ring route
--     already writes).
--  3. The 0049 / 0120 *_family_all policies (18 health / record tables + vet_notes) and routines_family_write only checked
--     the pet in WITH CHECK, so family could stamp rows to themselves and keep reading them after a revoke. Same owner anchor
--     0141 already uses. Every route already writes the pet's owner, so nothing in the app changes.
--  4. household_leaderboard_prefs own-row policy gets the pet check (anyone could pre-insert the opt-out row of any pet).
--
-- Idempotent (drop-if-exists + create / create or replace). HAND-APPLIED after merge: supabase/verify_0203.sql, every row PASS.
-- Proven as pawpi_app in test/integration/sharing-isolation.integration.test.ts.

-- ── 1a. follow guard: only the followed pet's owner may skip the request ─────────────────────────────────────────────
create or replace function app_guard_private_follow()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Roles that bypass row security (the migration owner, app_accept_follow_request / app_set_account_private running as
  -- their owner) may insert; the app's own role may not follow a private owner's dog without an accepted request, unless it
  -- is the owner's own dog. Family of the dog are NOT exempt (that let a co-carer's other circle in, transitively).
  if exists (select 1 from pg_roles where rolname = current_user and not rolsuper and not rolbypassrls)
     and app_pet_owner_private(new.followed_pet_id)
     and not app_owns_pet(new.followed_pet_id) then
    raise exception 'this account is private: send a follow request' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ── 1b. accept: no self-approval ──────────────────────────────────────────────────────────────────────────────────────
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
  if not found
     or not app_user_manages_pet(r.target_pet_id)
     or (app_user_manages_pet(r.requester_pet_id) and not app_owns_pet(r.target_pet_id)) then
    return null;
  end if;
  insert into pet_follows (follower_pet_id, followed_pet_id)
  values (r.requester_pet_id, r.target_pet_id)
  on conflict (follower_pet_id, followed_pet_id) do nothing;
  delete from pet_follow_requests where id = r.id;
  return r.requester_user_id;
end;
$$;

-- ── 1c. a grant that stops being active also ends the grantee's follows of a private pet ─────────────────────────────
create or replace function app_pet_caregivers_end_follows()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status = 'active' and new.status <> 'active' and app_pet_owner_private(new.pet_id) then
    delete from pet_follows f
    using pets fp
    where f.followed_pet_id = new.pet_id
      and fp.id = f.follower_pet_id
      and fp.owner_user_id = new.grantee_user_id;
    delete from pet_follow_requests r
    using pets rp
    where r.target_pet_id = new.pet_id
      and rp.id = r.requester_pet_id
      and rp.owner_user_id = new.grantee_user_id;
  end if;
  return new;
end;
$$;

revoke execute on function app_pet_caregivers_end_follows() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_pet_caregivers_end_follows() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_pet_caregivers_end_follows() to pawpi_app;

drop trigger if exists trg_pet_caregivers_end_follows on pet_caregivers;
create trigger trg_pet_caregivers_end_follows
  after update of status on pet_caregivers
  for each row execute function app_pet_caregivers_end_follows();

-- ── 2. pet_care_days / pet_streaks ────────────────────────────────────────────────────────────────────────────────────
drop policy if exists pet_care_days_owner_all on pet_care_days;
create policy pet_care_days_owner_all on pet_care_days
  for all
  using (owner_user_id = current_app_user_id())
  with check (owner_user_id = current_app_user_id() and app_owns_pet(pet_id));

drop policy if exists pet_streaks_owner_all on pet_streaks;
create policy pet_streaks_owner_all on pet_streaks
  for all
  using (owner_user_id = current_app_user_id())
  with check (owner_user_id = current_app_user_id() and app_owns_pet(pet_id));

drop policy if exists pet_care_days_caregiver_all on pet_care_days;
create policy pet_care_days_caregiver_all on pet_care_days
  for all
  using (app_user_has_pet_access(pet_id))
  with check (app_user_has_pet_access(pet_id)
              and owner_user_id = (select p.owner_user_id from pets p where p.id = pet_id));

drop policy if exists pet_streaks_caregiver_all on pet_streaks;
create policy pet_streaks_caregiver_all on pet_streaks
  for all
  using (app_user_has_pet_access(pet_id))
  with check (app_user_has_pet_access(pet_id)
              and owner_user_id = (select p.owner_user_id from pets p where p.id = pet_id));

-- ── 3. family write policies: anchor every row to the pet's owner ────────────────────────────────────────────────────
do $$
declare
  t text;
  family_tables text[] := array[
    'health_food_logs', 'health_general_checks', 'health_medical_care_logs', 'health_mobility_logs',
    'health_pee_logs', 'health_photo_checks', 'health_poo_logs', 'health_vomit_logs', 'health_walk_logs',
    'health_weight_logs', 'health_wellness_logs', 'health_timeline_events',
    'pet_allergies', 'pet_conditions', 'pet_lab_results', 'pet_surgeries', 'vet_documents',
    'reminder_dismissals', 'vet_notes'
  ];
begin
  foreach t in array family_tables loop
    execute format('drop policy if exists %I on %I', t || '_family_all', t);
    execute format(
      'create policy %I on %I for all '
      || 'using (app_user_has_pet_family(pet_id)) '
      || 'with check (app_user_has_pet_family(pet_id) '
      || 'and owner_user_id = (select p.owner_user_id from pets p where p.id = pet_id))',
      t || '_family_all', t
    );
  end loop;
end
$$;

drop policy if exists routines_family_write on routines;
create policy routines_family_write on routines
  for all
  using (app_user_has_pet_family(pet_id))
  with check (app_user_has_pet_family(pet_id)
              and owner_user_id = (select p.owner_user_id from pets p where p.id = pet_id));

-- ── 4. household_leaderboard_prefs: only the pet's owner writes its opt-out ──────────────────────────────────────────
drop policy if exists household_leaderboard_prefs_owner_all on household_leaderboard_prefs;
create policy household_leaderboard_prefs_owner_all on household_leaderboard_prefs
  for all
  using (owner_user_id = current_app_user_id())
  with check (owner_user_id = current_app_user_id() and app_owns_pet(pet_id));
