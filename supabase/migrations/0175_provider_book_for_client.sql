-- 0175_provider_book_for_client.sql
--
-- Business calendar → owner's PawPi app. When a business adds an appointment by hand
-- (business calendar, 0174) and the client's email belongs to a PawPi account, the
-- appointment is booked straight onto that owner's pet as a confirmed PawPi booking
-- (vet_appointments, source = 'provider'), so it shows in the owner's app as the pet's
-- next appointment and the owner is notified.
--
-- PRIVACY (product decision, Dec 2026): the business never sees the owner's pets. The pet is
-- picked INSIDE this function: the pet whose name matches the name the business typed
-- (case/space-insensitive), or the owner's only pet when no name was typed. Anything else
-- (no account, no match, several matches) returns NULL and the app keeps the hand-added
-- calendar entry exactly as before. Only a booking id ever leaves the function.
--
-- Why SECURITY DEFINER: staff have no INSERT policy on vet_appointments and cannot read
-- another user's pets (pets RLS). A staff INSERT policy would let any staff member write a
-- booking onto ANY user's pet; this function instead does the lookup + insert in one step,
-- only for a caller who is active staff of p_provider_id, and only onto a pet resolved from
-- that exact email. search_path pinned; EXECUTE only for pawpi_app.

create or replace function app_provider_book_for_client(
  p_provider_id integer,
  p_email       text,
  p_pet_name    text,
  p_service_id  integer,
  p_start_at    timestamptz,
  p_end_at      timestamptz,
  p_date        date,
  p_time        time,
  p_title       text,
  p_notes       text
)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner      integer;
  v_pet        integer;
  v_matches    integer;
  v_capability text;
  v_id         integer;
begin
  if p_provider_id is null or not app_is_active_staff_of(p_provider_id) then
    return null;
  end if;
  if p_email is null or btrim(p_email) = '' or p_start_at is null or p_end_at is null then
    return null;
  end if;
  -- A service, when given, must be this provider's.
  if p_service_id is not null and not exists (
    select 1 from provider_services s where s.id = p_service_id and s.provider_id = p_provider_id
  ) then
    return null;
  end if;

  select up.id into v_owner
  from auth_users au
  join user_profiles up on up.auth_user_id::text = au.id::text
  where lower(btrim(au.email)) = lower(btrim(p_email))
    and up.banned_at is null
  order by up.id
  limit 1;
  if v_owner is null then
    return null;
  end if;

  if p_pet_name is not null and btrim(p_pet_name) <> '' then
    select count(*), min(p.id) into v_matches, v_pet
    from pets p
    where p.owner_user_id = v_owner
      and lower(btrim(p.name)) = lower(btrim(p_pet_name));
  else
    select count(*), min(p.id) into v_matches, v_pet
    from pets p
    where p.owner_user_id = v_owner;
  end if;
  if v_matches <> 1 then
    return null;
  end if;

  select coalesce(
    (select c.capability from provider_capabilities c
      where c.provider_id = p_provider_id order by c.id limit 1),
    'vet'
  ) into v_capability;

  insert into vet_appointments (
    pet_id, owner_user_id, title, appointment_date, appointment_time, notes,
    provider_id, service_id, capability, start_at, end_at,
    source, booking_status, status
  ) values (
    v_pet, v_owner, coalesce(nullif(btrim(p_title), ''), 'Appointment'), p_date, p_time, p_notes,
    p_provider_id, p_service_id, v_capability, p_start_at, p_end_at,
    'provider', 'confirmed', 'scheduled'
  )
  returning id into v_id;

  return v_id;
end
$$;

revoke execute on function app_provider_book_for_client(integer, text, text, integer, timestamptz, timestamptz, date, time, text, text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_provider_book_for_client(integer, text, text, integer, timestamptz, timestamptz, date, time, text, text) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_provider_book_for_client(integer, text, text, integer, timestamptz, timestamptz, date, time, text, text) to pawpi_app;
