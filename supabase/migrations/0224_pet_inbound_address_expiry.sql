-- 0224_pet_inbound_address_expiry.sql
-- HUMAN-APPLIED through the approval-gated "DB migration" workflow. Verify: supabase/verify_0224.sql (every row PASS).
-- Apply AFTER 0221_pet_inbound_addresses.sql.
--
-- WHY. The forwarding address turned out to be an ONBOARDING tool, not a permanent channel (owner decision,
-- 2026-12-17): a new owner forwards the stack of old paperwork once, and from then on the clinic attaches records to
-- the pet's profile instead. An address that lives forever for a job that lasts a fortnight is a key left under the
-- mat, so the owner picks how long it lasts — 7, 30 or 90 days.
--
-- WHAT. One nullable column. NULL means "no expiry", which is what every address issued before this migration has:
-- an owner who already gave their vet an address does not get it cancelled underneath them by a deploy.
--
-- THE SILENT-LOSS PROBLEM, and why app_inbound_address_known exists. The mail vendor accepts a message at the door
-- before PawPi is asked anything, so an expired address cannot be refused at the SMTP level — the message is already
-- taken. Left alone, the clinic sends the certificate three weeks late and it vanishes with nobody told, which is the
-- one failure this whole feature exists to avoid. So the webhook tells the sender their address has expired.
--
-- That reply is exactly what the silence in app_inbound_address_pet was protecting against: an answer that differs
-- between a real address and a guessed one lets somebody fish for valid addresses. Hence TWO functions, and the split
-- matters — app_inbound_address_pet still answers nothing at all unless the address is live, and
-- app_inbound_address_known says only "this token was issued at some point", which is knowledge the sender of a
-- message to that very address already has. A guessed token is still met with silence.

alter table pet_inbound_addresses
  add column if not exists expires_at timestamptz;

comment on column pet_inbound_addresses.expires_at is
  'When this address stops accepting mail. NULL = never (addresses issued before 0224). The owner chooses 7, 30 or 90 days.';

-- Live addresses are looked up by token on every received message; the partial index keeps that one lookup cheap
-- once expired rows accumulate (they are kept, like revoked ones, so a token is never issued twice).
create index if not exists idx_pet_inbound_addresses_expiry
  on pet_inbound_addresses (expires_at) where revoked_at is null;

-- ─────────────────────────────────────────────────────────────────────────────
-- Unchanged in shape and in what it refuses to say: nothing about a token that was never issued, has been revoked,
-- or — now — has expired. The caller is still the mail vendor's webhook, with no identity in scope.
create or replace function app_inbound_address_pet(p_token text)
returns table (pet_id integer, owner_user_id integer)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.pet_id, a.owner_user_id
  from pet_inbound_addresses a
  where a.token = p_token
    and a.revoked_at is null
    and (a.expires_at is null or a.expires_at > now())
$$;

revoke execute on function app_inbound_address_pet(text) from public;
do $$
declare r text;
begin
  -- REVOKE ... FROM a role that does not exist is a hard error; the integration harness has no anon/authenticated.
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_inbound_address_pet(text) from %I', r);
    end if;
  end loop;
end $$;
grant execute on function app_inbound_address_pet(text) to pawpi_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- "Was this address ever a real one?" — true for a token that has been issued, whether it is now live, revoked or
-- expired. The webhook asks ONLY to decide whether to tell a sender their address no longer works, and it tells
-- nobody which pet, which owner, or when: a sender who writes to an address already knows that address.
--
-- Deliberately NOT a way to probe: a token never issued gets false, which is the same nothing a guess has always got.
create or replace function app_inbound_address_known(p_token text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from pet_inbound_addresses a where a.token = p_token)
$$;

revoke execute on function app_inbound_address_known(text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_inbound_address_known(text) from %I', r);
    end if;
  end loop;
end $$;
grant execute on function app_inbound_address_known(text) to pawpi_app;
