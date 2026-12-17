-- Accent-insensitive search: "Agatha" must find "Ágatha", "jimenez" must find "Jiménez".
-- The unaccent extension lives in schema `extensions` (Supabase convention, keeps it out of
-- public); app_unaccent wraps it so callers never need `extensions` on their search_path.

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;
-- app_unaccent (below) is SECURITY INVOKER, so it runs as pawpi_app and needs USAGE on this schema to see unaccent().
grant usage on schema extensions to pawpi_app;

create or replace function app_unaccent(p_text text)
returns text
language sql
stable
set search_path = public, extensions, pg_temp
as $$
  select extensions.unaccent(coalesce(p_text, ''))
$$;

revoke execute on function app_unaccent(text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_unaccent(text) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_unaccent(text) to pawpi_app;
