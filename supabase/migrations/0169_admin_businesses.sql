-- 0169_admin_businesses.sql — the admin console's Businesses screen: find a business listing and see its verification
-- status and the full history of "this is my business" requests on it. Read-only.
--
-- app_admin_search_businesses(q, n): SECURITY DEFINER because it must read draft listings and every request, which no
-- single caller's RLS shows. It starts with app_admin_can('claims.read') (owner + support, 0168) and raises for anyone else.
-- Search: listing number, or a name / slug fragment (LIKE wildcards taken literally); at most 50 rows.
-- Returns business facts that are already shown publicly or are listing metadata (name, slug, type, published/draft,
-- claim status, where it came from, who owns it by handle) and, per request: status, method, dates, the requester's and
-- the reviewer's handles. NOT returned: the request's evidence and note (they can hold phone numbers, emails, documents),
-- any email, any name of a person.
--
-- Verification status = providers.claim_status: 'unclaimed' (directory listing nobody has claimed), 'pending' (a request
-- is waiting), 'claimed' (owned: created by its owner, or a request was approved).
--
-- Depends on 0168 (app_admin_can). HAND-APPLIED after 0168: paste into the Supabase SQL editor, then run
-- supabase/verify_0169.sql (every row PASS). Until then the screen shows "not set up yet".

create or replace function app_admin_search_businesses(p_query text, p_limit integer default 25)
returns table (
  id                   integer,
  name                 text,
  slug                 text,
  provider_type        text,
  status               text,
  claim_status         text,
  source               text,
  is_directory_listing boolean,
  owner_user_id        integer,
  owner_username       text,
  created_at           timestamptz,
  claims               jsonb
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q       text := btrim(coalesce(p_query, ''));
  v_limit   integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_pattern text;
begin
  if not app_admin_can('claims.read') then
    raise exception 'app_admin_search_businesses: not allowed' using errcode = '42501';
  end if;
  if length(v_q) < 2 or length(v_q) > 120 then
    return;
  end if;
  v_pattern := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  select
    p.id,
    p.name::text,
    p.slug::text,
    p.provider_type::text,
    p.status::text,
    p.claim_status::text,
    p.source::text,
    (p.owner_user_profile_id = 2147000001),
    case when p.owner_user_profile_id = 2147000001 then null else p.owner_user_profile_id end,
    case when p.owner_user_profile_id = 2147000001 then null else own.username::text end,
    p.created_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id,
               'status', c.status,
               'method', c.method,
               'created_at', c.created_at,
               'decided_at', c.decided_at,
               'claimant_username', claimant.username,
               'decided_by_username', reviewer.username
             ) order by c.created_at desc, c.id desc)
      from provider_claims c
      left join user_profiles claimant on claimant.id = c.claimant_user_profile_id
      left join user_profiles reviewer on reviewer.id = c.decided_by
      where c.provider_id = p.id
    ), '[]'::jsonb)
  from providers p
  left join user_profiles own on own.id = p.owner_user_profile_id
  where (v_q ~ '^[0-9]{1,10}$' and p.id = v_q::integer)
     or lower(p.name) like v_pattern
     or lower(p.slug) like v_pattern
  order by p.created_at desc, p.id desc
  limit v_limit;
end;
$$;

revoke execute on function app_admin_search_businesses(text, integer) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_search_businesses(text, integer) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_search_businesses(text, integer) to pawpi_app;
