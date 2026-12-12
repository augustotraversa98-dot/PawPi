-- 0199_mp_token_refresh.sql
-- Keep each provider's MercadoPago connection alive. PURELY ADDITIVE: two SECURITY DEFINER functions + grants.
-- NO table, NO column, NO policy change.
--
-- WHY: a provider (vet, shop) connects MercadoPago once via OAuth; MercadoPago issues an access token that lives
-- 180 days (expires_in = 15552000) plus a refresh_token. Nothing renewed it, so ~180 days after connecting every
-- checkout for that provider would start failing until the provider reconnected by hand. The daily payments cron
-- (POST /api/payments/subscriptions/run) now renews tokens that are close to expiring.
--
-- WHY DEFINER: provider_payment_accounts is provider-admin-only FORCE RLS (0024). The cron runs with no user identity,
-- so it cannot read or write those rows directly. These two narrow functions are the only cross-provider path:
--   * app_mp_accounts_due_for_refresh(days)  lists connected MercadoPago rows whose token expires within `days`
--     (expiry = meta.expires_at when present, else updated_at + meta.expires_in seconds — updated_at is set on every
--     (re)connect). Returns provider_id, the ENCRYPTED refresh token and the computed expiry. Tokens are enc:v1:
--     ciphertext (ticket 2.16); only the app process holds PAYMENTS_TOKEN_KEY.
--   * app_mp_store_refreshed_token(...)      writes the renewed (already encrypted) tokens back for ONE provider.

create or replace function app_mp_accounts_due_for_refresh(p_within_days integer)
returns table (provider_id integer, refresh_token text, expires_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.provider_id, a.refresh_token, x.expires_at
  from provider_payment_accounts a
  cross join lateral (
    select coalesce(
      case when a.meta ? 'expires_at' then (a.meta->>'expires_at')::timestamptz end,
      case when (a.meta->>'expires_in') ~ '^[0-9]+$'
           then a.updated_at + make_interval(secs => (a.meta->>'expires_in')::double precision) end
    ) as expires_at
  ) x
  where a.rail = 'mercadopago'
    and a.status = 'connected'
    and a.refresh_token is not null
    and x.expires_at is not null
    and x.expires_at < now() + make_interval(days => greatest(p_within_days, 0))
  order by x.expires_at
$$;

create or replace function app_mp_store_refreshed_token(
  p_provider_id integer,
  p_access_token text,
  p_refresh_token text,
  p_meta jsonb
)
returns boolean
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  with u as (
    update provider_payment_accounts
       set access_token  = p_access_token,
           refresh_token = coalesce(p_refresh_token, refresh_token),
           meta          = coalesce(meta, '{}'::jsonb) || coalesce(p_meta, '{}'::jsonb),
           updated_at    = now()
     where provider_id = p_provider_id
       and rail = 'mercadopago'
       and status = 'connected'
       and p_access_token is not null
    returning 1
  )
  select exists (select 1 from u)
$$;

revoke execute on function app_mp_accounts_due_for_refresh(integer) from public;
revoke execute on function app_mp_store_refreshed_token(integer, text, text, jsonb) from public;
do $$
declare r text;
begin
  -- REVOKE ... FROM a role that does not exist is a hard error; the integration harness has no anon/authenticated.
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_mp_accounts_due_for_refresh(integer) from %I', r);
      execute format('revoke execute on function app_mp_store_refreshed_token(integer, text, text, jsonb) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_mp_accounts_due_for_refresh(integer) to pawpi_app;
grant execute on function app_mp_store_refreshed_token(integer, text, text, jsonb) to pawpi_app;
