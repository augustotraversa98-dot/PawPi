-- 0178_pet_species.sql — every pet has a species from a fixed list ("any-pet" foundation, Phase 0).
--
-- WHY: pets.species was free text with no default. The app always wrote "dog", so nothing stopped typos, mixed casing or
-- translated values. The app now asks what kind of pet it is (dog and cat first, then bird, horse, reptile, small
-- mammal, fish and "other"), and screens, reminders, health lists and analytics read the species. That only works if
-- the stored value is a stable lowercase key. Display names come from the app's translations (EN + ES), never from here.
--
-- WHAT:
--   1. Backfill: trim + lowercase; English and Spanish synonyms map to their key (perro → dog, gato → cat, …);
--      NULL / empty → 'dog' (what the app always created); anything else → 'other'.
--   2. pets.species: DEFAULT 'dog', NOT NULL, CHECK against the 8 keys. Builds already installed send no species
--      or "dog", so they keep working. Text + CHECK (not an enum type) so a later migration can add a key.
--   3. app_admin_pets_by_species(): counts per species for the admin console (pets, owners, new pets in 30 days,
--      posts in 30 days, active routines). Counts only: no names, ids or content. Demo accounts and the directory's
--      system account are left out, like app_admin_overview() (0167).
--
-- The key list is mirrored in anything/apps/web/src/lib/species.js and anything/apps/mobile/src/constants/species.js
-- (a web test fails if the three drift).
--
-- HAND-APPLIED: run in the Supabase SQL editor after merge, then supabase/verify_0178.sql (every row PASS).
-- Idempotent: safe to run twice.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Backfill to stable keys.
update pets
set species = case
    when nullif(btrim(species), '') is null then 'dog'
    when lower(btrim(species)) in ('dog', 'perro', 'perra', 'canine', 'canino', 'puppy', 'cachorro') then 'dog'
    when lower(btrim(species)) in ('cat', 'gato', 'gata', 'feline', 'felino', 'kitten', 'gatito') then 'cat'
    when lower(btrim(species)) in ('bird', 'ave', 'pájaro', 'pajaro', 'parrot', 'loro') then 'bird'
    when lower(btrim(species)) in ('horse', 'caballo', 'yegua', 'pony', 'poni') then 'horse'
    when lower(btrim(species)) in ('reptile', 'reptil', 'lizard', 'snake', 'turtle', 'tortuga', 'iguana') then 'reptile'
    when lower(btrim(species)) in ('small_mammal', 'small pet', 'rabbit', 'conejo', 'hamster', 'guinea pig',
                                   'cobayo', 'ferret', 'hurón', 'huron') then 'small_mammal'
    when lower(btrim(species)) in ('fish', 'pez', 'peces') then 'fish'
    when lower(btrim(species)) = 'other' then 'other'
    else 'other'
  end
where species is null
   or species not in ('dog', 'cat', 'bird', 'horse', 'reptile', 'small_mammal', 'fish', 'other');

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Constrain.
alter table pets alter column species set default 'dog';
alter table pets alter column species set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'pets_species_check' and conrelid = 'public.pets'::regclass
  ) then
    alter table pets add constraint pets_species_check
      check (species in ('dog', 'cat', 'bird', 'horse', 'reptile', 'small_mammal', 'fish', 'other'));
  end if;
end
$$;

comment on column pets.species is
  'Stable species key: dog | cat | bird | horse | reptile | small_mammal | fish | other (0178). Never translated text; '
  'the breed column holds the specific animal ("Siamese", "Bearded dragon").';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Admin console: counts per species.
create or replace function app_admin_pets_by_species()
returns table (
  species          text,
  pets             integer,
  owners           integer,
  new_pets_30d     integer,
  posts_30d        integer,
  active_routines  integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not app_is_admin() then
    raise exception 'app_admin_pets_by_species: not an admin' using errcode = '42501';
  end if;

  return query
  with real_pets as (
    select p.id, p.species, p.owner_user_id, p.created_at
    from pets p
    join user_profiles up on up.id = p.owner_user_id
    where up.id <> 2147000001
      and not up.is_demo
  )
  select
    rp.species,
    count(*)::integer,
    count(distinct rp.owner_user_id)::integer,
    count(*) filter (where rp.created_at >= now() - interval '30 days')::integer,
    coalesce(sum((select count(*) from posts po
                  where po.pet_id = rp.id
                    and po.hidden_at is null
                    and po.created_at >= now() - interval '30 days')), 0)::integer,
    coalesce(sum((select count(*) from routines r
                  where r.pet_id = rp.id
                    and r.is_active
                    and r.deleted_at is null)), 0)::integer
  from real_pets rp
  group by rp.species
  order by count(*) desc, rp.species;
end;
$$;

revoke execute on function app_admin_pets_by_species() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_admin_pets_by_species() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_admin_pets_by_species() to pawpi_app;
