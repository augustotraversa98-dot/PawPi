-- Undo 0222. Run it with the app code that uses it already reverted. Histories already accepted stay accepted.
delete from notifications where type = 'clinic_history_offered';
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
    'record_import_ready'
  ]::text[]));

drop function if exists app_clinic_invite_key(integer);
drop function if exists app_clinic_invite_recipient(integer);
drop function if exists app_clinic_invite_to_account(integer, integer, integer, text, text, integer);
drop function if exists app_clinic_client_accounts(integer, integer[]);
drop function if exists app_clinic_known_accounts(integer);

-- The links already made do not need the invitation they came from.
update clinic_patient_links set invite_id = null where invite_id in (select id from clinic_owner_invites where channel = 'app');
delete from clinic_owner_invites where channel = 'app';
alter table clinic_owner_invites drop constraint if exists clinic_owner_invites_channel_check;
drop index if exists idx_clinic_owner_invites_target;
alter table clinic_owner_invites drop column if exists target_user_id;
alter table clinic_owner_invites add constraint clinic_owner_invites_channel_check check (
  (channel = 'email' and email is not null and phone_last4 is null)
  or (channel = 'whatsapp' and phone_last4 is not null and phone_last4 ~ '^[0-9]{4}$'));

-- The three functions as 0219 wrote them.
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
                              from pets o where o.owner_user_id = v_uid and lower(btrim(o.name)) = lower(btrim(p.name)))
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

  if i.channel = 'whatsapp' and not clinic_account_holds_email(v_uid, i.email) then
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
  select email into v_email from clinic_owner_invites where id = p_invite_id;
  if not found or v_email is null then return false; end if;
  insert into clinic_invite_opt_outs (email_hash) values (encode(sha256(convert_to(v_email, 'UTF8')), 'hex'))
    on conflict do nothing;
  update clinic_owner_invites set revoked_at = now()
    where email = v_email and used_at is null and revoked_at is null and declined_at is null;
  return true;
end;
$$;
