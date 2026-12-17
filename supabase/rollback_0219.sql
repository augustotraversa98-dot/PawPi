-- Undo 0219. Run it with the app code that uses it already reverted. Codes already shown to people are lost, and the
-- invitations sent by WhatsApp stop working (they cannot be told apart from the others without these columns).
drop index if exists uq_vet_appointments_booking_code;
drop index if exists uq_clinic_appointments_booking_code;
alter table vet_appointments drop constraint if exists vet_appointments_origin_check;
alter table vet_appointments    drop column if exists booking_code, drop column if exists origin;
alter table clinic_appointments drop column if exists booking_code, drop column if exists external_number;
drop function if exists app_new_booking_code();

delete from clinic_owner_invites where channel = 'whatsapp' and used_at is null;
update clinic_owner_invites set email = '' where email is null;
alter table clinic_owner_invites drop constraint if exists clinic_owner_invites_channel_check;
alter table clinic_owner_invites drop column if exists channel, drop column if exists phone_last4;
alter table clinic_owner_invites alter column email set not null;
drop function if exists app_clinic_invite_create(integer, integer, text, text, integer, text);

-- The five functions as 0215 wrote them.
create or replace function app_clinic_invite_create(
  p_provider_id integer, p_client_id integer, p_code_hash text, p_token_hash text, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   integer := current_app_user_id();
  c       clinic_clients;
  v_email text;
  v_id    integer;
  v_pets  jsonb;
begin
  if v_uid is null or not coalesce(app_is_active_staff_of(p_provider_id), false) then
    return jsonb_build_object('result', 'forbidden');
  end if;
  select * into c from clinic_clients
    where id = p_client_id and provider_id = p_provider_id and deleted_at is null for update;
  if not found then return jsonb_build_object('result', 'client_not_found'); end if;

  v_email := lower(btrim(coalesce(c.email, '')));
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    return jsonb_build_object('result', 'no_email');
  end if;
  if exists (select 1 from clinic_invite_opt_outs
             where email_hash = encode(sha256(convert_to(v_email, 'UTF8')), 'hex')) then
    return jsonb_build_object('result', 'opted_out');
  end if;
  -- Writing to somebody who did not ask: three times in a week is the most.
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
  insert into clinic_owner_invites (provider_id, client_id, email, code_hash, token_hash, expires_at, created_by_user_id)
    values (p_provider_id, c.id, v_email, p_code_hash, p_token_hash,
            now() + make_interval(days => least(greatest(p_days, 1), 30)), v_uid)
    returning id into v_id;
  insert into clinic_owner_invite_patients (invite_id, patient_id)
    select v_id, (e ->> 'id')::integer from jsonb_array_elements(v_pets) e;

  return jsonb_build_object(
    'result', 'ok', 'invite_id', v_id, 'email', v_email, 'client_name', c.name, 'pets', v_pets,
    'expires_at', (select expires_at from clinic_owner_invites where id = v_id),
    'clinic_name', (select name from providers where id = p_provider_id),
    'sender_name', (select full_name from user_profiles where id = v_uid),
    'visits', (select count(*) from clinic_visits v join clinic_owner_invite_patients ip on ip.patient_id = v.patient_id
               where ip.invite_id = v_id and v.deleted_at is null),
    'vaccines', (select count(*) from clinic_treatments t join clinic_owner_invite_patients ip on ip.patient_id = t.patient_id
                 where ip.invite_id = v_id and t.deleted_at is null and t.kind = 'vaccine'));
end;
$$;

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
    'email_hint', left(i.email, 1) || '***@' || split_part(i.email, '@', 2),
    'needs_email_code', case when v_uid is null then null else not clinic_account_holds_email(v_uid, i.email) end,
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

create or replace function app_clinic_invite_confirm_start(p_hash text, p_confirm_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid integer := current_app_user_id();
  i     clinic_owner_invites;
begin
  if v_uid is null then raise exception 'no identity'; end if;
  select * into i from clinic_owner_invites where token_hash = p_hash or code_hash = p_hash for update;
  if clinic_invite_state(i) <> 'ok' then return jsonb_build_object('result', clinic_invite_state(i)); end if;
  if i.confirm_sends >= 5 then return jsonb_build_object('result', 'too_many'); end if;
  update clinic_owner_invites
    set confirm_hash = p_confirm_hash, confirm_user_id = v_uid, confirm_attempts = 0,
        confirm_sends = confirm_sends + 1, confirm_expires_at = now() + interval '15 minutes'
    where id = i.id;
  return jsonb_build_object('result', 'ok', 'email', i.email,
    'clinic_name', (select name from providers where id = i.provider_id));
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

  if not clinic_account_holds_email(v_uid, i.email) then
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
  if not found then return false; end if;
  insert into clinic_invite_opt_outs (email_hash) values (encode(sha256(convert_to(v_email, 'UTF8')), 'hex'))
    on conflict do nothing;
  update clinic_owner_invites set revoked_at = now()
    where email = v_email and used_at is null and revoked_at is null and declined_at is null;
  return true;
end;
$$;

revoke execute on function app_clinic_invite_create(integer, integer, text, text, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_clinic_invite_create(integer, integer, text, text, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_clinic_invite_create(integer, integer, text, text, integer) to pawpi_app;
