-- 0222_clinic_history_to_account.sql
-- HUMAN-APPLIED through the approval-gated "DB migration" workflow. Verify: supabase/verify_0222.sql (every row PASS).
-- Apply AFTER 0219 and 0220 (both write the list of notification types; it stops by itself otherwise). Undo: supabase/rollback_0222.sql.
--
-- WHY (Tats, 2026-12-17).
--   1. The owner may already have the pet in PawPi, maybe under another name. The invitation now offers every pet of
--      theirs that it could be, not only the ones called the same.
--   2. Somebody who already uses PawPi should not get a code to join it.
--   3. After vet A, vet B must be able to send its own history of the same pet to the owner's account. The owner gets a
--      notification and accepts or declines.
--
-- An invitation "by app" (channel 'app') names the account it is for, and only that account can accept it. The clinic
-- may only name somebody it already deals with in PawPi: a booking, a record shared with it, a chat, or a client of its
-- own who already accepted. It never learns whether an email or a phone has an account.
--
-- Nothing is linked or copied until the owner accepts. Adds one column and replaces three functions; changes no row.

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notifications_type_check'
                   and pg_get_constraintdef(oid) like '%record_import_ready%') then
    raise exception 'apply 0220 before 0222';
  end if;
end
$$;

alter table clinic_owner_invites
  add column if not exists target_user_id integer references user_profiles(id) on delete cascade;
create index if not exists idx_clinic_owner_invites_target on clinic_owner_invites (target_user_id) where target_user_id is not null;
alter table clinic_owner_invites drop constraint if exists clinic_owner_invites_channel_check;
alter table clinic_owner_invites add constraint clinic_owner_invites_channel_check check (
  (channel = 'email' and email is not null and phone_last4 is null and target_user_id is null)
  or (channel = 'whatsapp' and phone_last4 is not null and phone_last4 ~ '^[0-9]{4}$' and target_user_id is null)
  or (channel = 'app' and target_user_id is not null and email is null and phone_last4 is null));

-- ─── 1. Who this business already deals with in PawPi ────────────────────────────────────────────────────────────────
-- With the names of the pets it knows them by, never the rest of theirs. Empty for anybody who is not its staff.
create or replace function app_clinic_known_accounts(p_provider_id integer)
returns table (user_id integer, name text, username text, pets text[])
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with known as (
    select va.owner_user_id as uid, va.pet_id from vet_appointments va
      where va.provider_id = p_provider_id and va.deleted_at is null
    union
    select g.owner_user_id, g.pet_id from care_access_grants g
      where g.provider_id = p_provider_id and g.status = 'active' and (g.expires_at is null or g.expires_at > now())
    union
    select mt.owner_user_id, null from message_threads mt where mt.provider_id = p_provider_id
    union
    select l.owner_user_id, l.pet_id from clinic_patient_links l
      where l.provider_id = p_provider_id and l.unlinked_at is null
  )
  select up.id, coalesce(nullif(btrim(up.full_name), ''), up.username)::text, up.username::text,
         coalesce(array_agg(distinct pe.name order by pe.name) filter (where pe.id is not null), '{}')
  from known k
  join user_profiles up on up.id = k.uid and up.banned_at is null
  left join pets pe on pe.id = k.pet_id and pe.owner_user_id = up.id
  where app_is_active_staff_of(p_provider_id) and not app_user_is_blocked(up.id, current_app_user_id())
  group by up.id
$$;

-- For each of these clients, the account we are sure is theirs: the one that accepted before or, among the accounts the
-- business already deals with, the one whose confirmed email is the client's.
create or replace function app_clinic_client_accounts(p_provider_id integer, p_client_ids integer[])
returns table (client_id integer, user_id integer, name text, why text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct on (c.id) c.id, a.user_id, a.name, case when a.user_id = c.user_id then 'joined' else 'email' end
  from clinic_clients c
  join app_clinic_known_accounts(p_provider_id) a
    on a.user_id = c.user_id
    or (c.user_id is null and c.email is not null and clinic_account_holds_email(a.user_id, lower(btrim(c.email))))
  where c.provider_id = p_provider_id and c.id = any (p_client_ids) and c.deleted_at is null
  order by c.id, (a.user_id = c.user_id) desc nulls last, a.user_id
$$;

-- ─── 2. Sending the history to an account ────────────────────────────────────────────────────────────────────────────
-- Like app_clinic_invite_create, for an account. Its answer carries the account's address, for the email the server
-- sends: the route must never show it.
create or replace function app_clinic_invite_to_account(
  p_provider_id integer, p_client_id integer, p_user_id integer, p_code_hash text, p_token_hash text, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   integer := current_app_user_id();
  c       clinic_clients;
  v_id    integer;
  v_pets  jsonb;
  v_email text;
begin
  if v_uid is null or not coalesce(app_is_active_staff_of(p_provider_id), false) then
    return jsonb_build_object('result', 'forbidden');
  end if;
  select * into c from clinic_clients
    where id = p_client_id and provider_id = p_provider_id and deleted_at is null for update;
  if not found then return jsonb_build_object('result', 'client_not_found'); end if;
  if not exists (select 1 from app_clinic_known_accounts(p_provider_id) a where a.user_id = p_user_id) then
    return jsonb_build_object('result', 'account_unknown');
  end if;
  -- "It isn't my pet" is an answer: the same person is not asked about the same client again.
  if exists (select 1 from clinic_owner_invites
             where client_id = c.id and target_user_id = p_user_id and declined_at is not null) then
    return jsonb_build_object('result', 'account_declined');
  end if;
  if (select count(*) from clinic_owner_invites
      where client_id = c.id and sent_at > now() - interval '7 days') >= 3 then
    return jsonb_build_object('result', 'too_many');
  end if;

  select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.id) into v_pets
  from clinic_patients p
  where p.client_id = c.id and p.provider_id = p_provider_id and p.deleted_at is null
    and p.pet_id is null and p.claimed_at is null and p.deceased_on is null;
  if v_pets is null then return jsonb_build_object('result', 'no_pets'); end if;

  update clinic_owner_invites set revoked_at = now()
    where client_id = c.id and used_at is null and revoked_at is null and declined_at is null;
  insert into clinic_owner_invites
      (provider_id, client_id, code_hash, token_hash, expires_at, created_by_user_id, channel, target_user_id, sent_at)
    values (p_provider_id, c.id, p_code_hash, p_token_hash,
            now() + make_interval(days => least(greatest(p_days, 1), 30)), v_uid, 'app', p_user_id, now())
    returning id into v_id;
  insert into clinic_owner_invite_patients (invite_id, patient_id)
    select v_id, (e ->> 'id')::integer from jsonb_array_elements(v_pets) e;

  select lower(btrim(u.email)) into v_email
    from user_profiles up join auth_users u on u.id = up.auth_user_id where up.id = p_user_id;
  if not clinic_account_holds_email(p_user_id, v_email)
     or exists (select 1 from clinic_invite_opt_outs
                where email_hash = encode(sha256(convert_to(v_email, 'UTF8')), 'hex')) then
    v_email := null;
  end if;
  return jsonb_build_object('result', 'ok', 'invite_id', v_id, 'pets', v_pets, 'email', v_email,
    'expires_at', (select expires_at from clinic_owner_invites where id = v_id),
    'clinic_name', (select name from providers where id = p_provider_id),
    'sender_name', (select full_name from user_profiles where id = v_uid));
end;
$$;

-- Whose bell an invitation this person just sent should ring: the account it names or, sent by email or WhatsApp, the
-- one whose confirmed email it is. For the server only: the sender is never told whether there is one.
create or replace function app_clinic_invite_recipient(p_invite_id integer)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.id from clinic_owner_invites i
  cross join lateral (
    select i.target_user_id as id where i.target_user_id is not null
    union all
    select up.id from auth_users u join user_profiles up on up.auth_user_id = u.id
      where i.target_user_id is null and i.email is not null and lower(btrim(u.email)) = i.email
        and clinic_account_holds_email(up.id, i.email) and up.banned_at is null
  ) a
  where i.id = p_invite_id and i.created_by_user_id = current_app_user_id()
    and not app_user_is_blocked(a.id, current_app_user_id())
  limit 1
$$;

-- The notification names the invitation by its number. This gives the key the other functions take, to the person it is
-- for and to nobody else.
create or replace function app_clinic_invite_key(p_invite_id integer)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select i.token_hash from clinic_owner_invites i
  where i.id = p_invite_id and current_app_user_id() is not null
    and (i.target_user_id = current_app_user_id()
         or (i.target_user_id is null and i.email is not null and clinic_account_holds_email(current_app_user_id(), i.email)))
$$;

-- ─── 3. The owner's side, replaced: an invitation for one account, and which of my pets it is ────────────────────────
create or replace function app_clinic_invite_preview(p_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   integer := current_app_user_id();
  i       clinic_owner_invites;
  v_state text;
begin
  select * into i from clinic_owner_invites where token_hash = p_hash or code_hash = p_hash;
  v_state := clinic_invite_state(i);
  if v_state = 'used' and v_uid is not null and i.used_by_user_id = v_uid then
    return jsonb_build_object('result', 'already_yours');
  end if;
  if v_state <> 'ok' then return jsonb_build_object('result', v_state); end if;
  return jsonb_build_object(
    'result', 'ok',
    'clinic_name', (select name from providers where id = i.provider_id),
    'sender_name', (select full_name from user_profiles where id = i.created_by_user_id),
    'expires_at', i.expires_at,
    -- Sent to one account: no other can accept it, even holding the link.
    'wrong_account', i.channel = 'app' and v_uid is not null and v_uid <> i.target_user_id,
    'channel', i.channel,
    'email_hint', case when i.channel = 'email' then left(i.email, 1) || '***@' || split_part(i.email, '@', 2) end,
    'needs_email_code', case when v_uid is null then null
                             else i.channel = 'email' and not clinic_account_holds_email(v_uid, i.email) end,
    'needs_phone_digits', case when v_uid is null then null
                               else i.channel = 'whatsapp' and not clinic_account_holds_email(v_uid, i.email) end,
    'pets', (select coalesce(jsonb_agg(jsonb_build_object(
                'patient_id', p.id, 'name', p.name, 'species', p.species_key,
                -- The caller's own pets with that name: "is this the same Mango?"
                'same_name', (select coalesce(jsonb_agg(jsonb_build_object('pet_id', o.id, 'name', o.name) order by o.id), '[]'::jsonb)
                              from pets o where o.owner_user_id = v_uid and lower(btrim(o.name)) = lower(btrim(p.name))),
                -- Every pet of the caller this could be, whatever it is called there: "is this one of yours?" Not one of
                -- another kind, nor one this clinic already has linked.
                'your_pets', (select coalesce(jsonb_agg(jsonb_build_object('pet_id', o.id, 'name', o.name,
                                        'same', lower(btrim(o.name)) = lower(btrim(p.name)))
                                      order by lower(btrim(o.name)) <> lower(btrim(p.name)), o.name, o.id), '[]'::jsonb)
                              from pets o
                              where o.owner_user_id = v_uid
                                and (o.species is null or p.species_key is null or o.species = p.species_key)
                                and not exists (select 1 from clinic_patients x
                                                where x.provider_id = i.provider_id and x.pet_id = o.id))
              ) order by p.id), '[]'::jsonb)
             from clinic_owner_invite_patients ip join clinic_patients p on p.id = ip.patient_id
             where ip.invite_id = i.id and p.client_id = i.client_id and p.deleted_at is null
               and p.pet_id is null and p.claimed_at is null and p.deceased_on is null));
end;
$$;

create or replace function app_clinic_invite_accept(p_hash text, p_choices jsonb, p_confirm_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     integer := current_app_user_id();
  i         clinic_owner_invites;
  p         clinic_patients;
  v_choice  text;
  v_pet     integer;
  v_new     boolean;
  v_plan    jsonb := '[]'::jsonb;
  v_ask     jsonb := '[]'::jsonb;
  v_linked  jsonb := '[]'::jsonb;
  v_taken   integer[] := '{}';
  e         jsonb;
begin
  if v_uid is null then raise exception 'no identity'; end if;
  select * into i from clinic_owner_invites where token_hash = p_hash or code_hash = p_hash for update;
  if clinic_invite_state(i) <> 'ok' then
    if i.used_by_user_id = v_uid then return jsonb_build_object('result', 'already_yours'); end if;
    return jsonb_build_object('result', clinic_invite_state(i));
  end if;

  if i.channel = 'app' then
    if i.target_user_id <> v_uid then return jsonb_build_object('result', 'wrong_account'); end if;
  elsif i.channel = 'whatsapp' and not clinic_account_holds_email(v_uid, i.email) then
    if p_confirm_hash is null then return jsonb_build_object('result', 'confirm_phone'); end if;
    if p_confirm_hash <> encode(sha256(convert_to(p_hash || ':' || i.phone_last4, 'UTF8')), 'hex') then
      -- Four digits are few: five wrong answers, by anybody, end the invitation.
      update clinic_owner_invites
        set confirm_attempts = confirm_attempts + 1,
            revoked_at = case when confirm_attempts >= 4 then now() end
        where id = i.id;
      return jsonb_build_object('result', case when i.confirm_attempts >= 4 then 'revoked' else 'phone_wrong' end);
    end if;
  elsif not clinic_account_holds_email(v_uid, i.email) then
    if p_confirm_hash is null then return jsonb_build_object('result', 'confirm_email'); end if;
    if i.confirm_hash is null or i.confirm_user_id is distinct from v_uid or i.confirm_expires_at <= now()
       or i.confirm_attempts >= 5 then
      return jsonb_build_object('result', 'confirm_expired');
    end if;
    if i.confirm_hash <> p_confirm_hash then
      update clinic_owner_invites set confirm_attempts = confirm_attempts + 1 where id = i.id;
      return jsonb_build_object('result', 'confirm_wrong');
    end if;
  end if;

  for p in
    select cp.* from clinic_patients cp join clinic_owner_invite_patients ip on ip.patient_id = cp.id
    where ip.invite_id = i.id and cp.client_id = i.client_id and cp.provider_id = i.provider_id
      and cp.deleted_at is null and cp.pet_id is null and cp.claimed_at is null and cp.deceased_on is null
    order by cp.id for update of cp
  loop
    v_choice := coalesce(p_choices, '{}'::jsonb) ->> p.id::text;
    if v_choice = 'skip' then continue; end if;
    if v_choice is null then
      if exists (select 1 from pets o where o.owner_user_id = v_uid and lower(btrim(o.name)) = lower(btrim(p.name))) then
        v_ask := v_ask || to_jsonb(p.id);
        continue;
      end if;
      v_choice := 'new';
    end if;
    if v_choice = 'new' then
      v_plan := v_plan || jsonb_build_object('patient_id', p.id, 'pet_id', null);
      continue;
    end if;
    if v_choice !~ '^[0-9]{1,9}$' then return jsonb_build_object('result', 'bad_choice', 'patient_id', p.id); end if;
    v_pet := v_choice::integer;
    if v_pet = any (v_taken)
       or not exists (select 1 from pets o where o.id = v_pet and o.owner_user_id = v_uid)
       or exists (select 1 from clinic_patients x where x.provider_id = i.provider_id and x.pet_id = v_pet) then
      return jsonb_build_object('result', 'bad_choice', 'patient_id', p.id);
    end if;
    -- A cat's history on a dog is always a mistake.
    if exists (select 1 from pets o where o.id = v_pet and o.species is not null and p.species_key is not null
                                      and o.species <> p.species_key) then
      return jsonb_build_object('result', 'species_differs', 'patient_id', p.id);
    end if;
    v_taken := v_taken || v_pet;
    v_plan := v_plan || jsonb_build_object('patient_id', p.id, 'pet_id', v_pet);
  end loop;

  if jsonb_array_length(v_ask) > 0 then return jsonb_build_object('result', 'choose_pet', 'patients', v_ask); end if;
  if jsonb_array_length(v_plan) = 0 then return jsonb_build_object('result', 'nothing_chosen'); end if;

  for e in select * from jsonb_array_elements(v_plan) loop
    select * into p from clinic_patients where id = (e ->> 'patient_id')::integer;
    v_pet := (e ->> 'pet_id')::integer;
    v_new := v_pet is null;
    if v_new then
      insert into pets (owner_user_id, name, species, breed, gender, birthday, weight, weight_unit)
        values (v_uid, p.name, p.species_key, p.breed, case when p.sex in ('male', 'female') then p.sex end,
                p.birth_date, case when p.weight_kg > 0 and p.weight_kg < 1000 then p.weight_kg end, 'kg')
        returning id into v_pet;
    end if;
    update clinic_patients set pet_id = v_pet, claimed_at = now(), updated_at = now() where id = p.id;
    insert into clinic_patient_links (provider_id, patient_id, pet_id, owner_user_id, invite_id, pet_created)
      values (i.provider_id, p.id, v_pet, v_uid, i.id, v_new);
    v_linked := v_linked || jsonb_build_object('patient_id', p.id, 'pet_id', v_pet, 'pet_name', p.name, 'created', v_new);
  end loop;

  update clinic_clients set user_id = v_uid, updated_at = now() where id = i.client_id;
  update clinic_owner_invites set used_at = now(), used_by_user_id = v_uid, confirm_hash = null where id = i.id;
  return jsonb_build_object('result', 'ok', 'provider_id', i.provider_id, 'invited_by', i.created_by_user_id,
    'clinic_name', (select name from providers where id = i.provider_id), 'linked', v_linked);
end;
$$;

create or replace function app_clinic_invite_opt_out(p_invite_id integer)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
begin
  -- One sent to an account has no address on it: the email went to the account's own.
  select coalesce(i.email, case when i.channel = 'app' then (
           select lower(btrim(u.email)) from user_profiles up join auth_users u on u.id = up.auth_user_id
           where up.id = i.target_user_id) end)
    into v_email from clinic_owner_invites i where i.id = p_invite_id;
  if not found or v_email is null then return false; end if;
  insert into clinic_invite_opt_outs (email_hash) values (encode(sha256(convert_to(v_email, 'UTF8')), 'hex'))
    on conflict do nothing;
  update clinic_owner_invites set revoked_at = now()
    where (email = v_email or id = p_invite_id) and used_at is null and revoked_at is null and declined_at is null;
  return true;
end;
$$;

-- ─── 4. The notification ─────────────────────────────────────────────────────────────────────────────────────────────
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type = any (array[
    -- existing (through 0207)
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
    'report_resolved','content_removed',
    -- a document was read and is waiting for the owner to accept or edit it (this migration)
    'record_import_ready',
    -- a clinic sent its history of the person's pet: they accept or decline (0222; subject_ref = the invitation)
    'clinic_history_offered'
  ]::text[]));

do $$
declare
  f text;
  r text;
begin
  foreach f in array array[
    'app_clinic_known_accounts(integer)',
    'app_clinic_client_accounts(integer, integer[])',
    'app_clinic_invite_to_account(integer, integer, integer, text, text, integer)',
    'app_clinic_invite_recipient(integer)',
    'app_clinic_invite_key(integer)',
    'app_clinic_invite_preview(text)',
    'app_clinic_invite_accept(text, jsonb, text)',
    'app_clinic_invite_opt_out(integer)'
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
