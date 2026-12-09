-- 0180_record_change_values.sql
-- The change history shows what a field was before and after an edit, and an edit can be reverted.
--
-- WHY
--   0176 logs who added, edited and removed each part of a pet's clinical history, but an edit only names the fields that
--   changed ("Cambió: solicitado por"). The owner asked to see the change itself ("Dra. Reyes → Dra. Reyes Maria") and to
--   undo an edit from the history.
--
-- WHAT
--   1. pet_record_changes.changed_values jsonb: for an 'edited' row, { field: { "old": …, "new": … } }. A value longer
--      than 2000 characters is not copied ({ "omitted": true }): the line then names the field only and cannot be reverted.
--      Rows written before this migration have none and keep reading "Changed: <fields>".
--   2. app_record_change_log() (0176) also fills changed_values. Same function otherwise, same triggers (they call it by name).
--   3. app_record_change_revert(change_id): puts the old values of one edit back. SECURITY INVOKER: it reads the change and
--      updates the record under the caller's own RLS, so it can only touch what the caller may already edit. It refuses
--      (and changes nothing) when the record is gone, was added by a vet, or was edited again since (any of those fields
--      no longer holds the edit's new value), so a revert never overwrites a later change. The revert itself is logged by
--      the 0176 trigger as a new edit, so the history stays complete.
--
-- RULES
--   • No new table, policy or grant on a table. pet_record_changes stays append-only for pawpi_app (0176): only the
--     SECURITY DEFINER trigger writes it. The values copied are the record's own fields, which the same owner and family
--     members can already read on the record itself (the table's two SELECT policies are unchanged).
--   • Every new or replaced function: pinned search_path, EXECUTE revoked from PUBLIC / anon / authenticated, granted to
--     pawpi_app.
--
-- ADDITIVE and IDEMPOTENT. Needs 0176. The server deployed before this migration ignores the new column; the new server
-- reads the history without values (and offers no revert) on a database without it.
-- HAND-APPLIED after merge, after 0176; then run supabase/verify_0180.sql (every row PASS).

-- ── 1. changed_values ────────────────────────────────────────────────────────────────────────────────────────
alter table pet_record_changes add column if not exists changed_values jsonb;

comment on column pet_record_changes.changed_values is
  'For an edit: { field: { old, new } } (0180), or { field: { omitted: true } } for a value over 2000 characters. '
  'NULL for adds, removals, restores and rows written before 0180.';

-- ── 2. the logger, now with values ───────────────────────────────────────────────────────────────────────────
create or replace function app_record_change_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row       jsonb := to_jsonb(coalesce(new, old));
  v_old       jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_pet_id    integer := (v_row ->> 'pet_id')::int;
  v_actor     integer := app_record_actor();
  v_owner     integer;
  v_type      text;
  v_label     text;
  v_action    text;
  v_kind      text;
  v_provider  integer;
  v_actor_lbl text;
  v_fields    text[] := '{}';
  v_values    jsonb;
begin
  select p.owner_user_id into v_owner from pets p where p.id = v_pet_id;
  -- The pet is being deleted (its records cascade): its history goes with it.
  if v_owner is null then
    return null;
  end if;

  v_type := case tg_table_name
    when 'pet_allergies' then 'allergy'
    when 'pet_conditions' then 'condition'
    when 'pet_surgeries' then 'surgery'
    when 'pet_lab_results' then 'lab_result'
    when 'vet_notes' then 'vet_note'
    when 'vet_documents' then 'document'
    when 'pet_vaccinations' then 'vaccination'
    when 'pet_medications' then 'medication'
    when 'pet_medical_profiles' then 'medical_profile'
  end;
  v_label := left(btrim(coalesce(
    v_row ->> 'allergen', v_row ->> 'condition', v_row ->> 'procedure', v_row ->> 'test_name',
    case when tg_table_name = 'vet_notes' then regexp_replace(v_row ->> 'note', '\s+', ' ', 'g') end,
    v_row ->> 'name'
  )), 120);

  if tg_op = 'INSERT' then
    v_action := case when v_row ->> 'deleted_at' is null then 'added' else null end;
  elsif tg_op = 'DELETE' then
    v_action := case when v_row ->> 'deleted_at' is null then 'removed' else null end; -- already logged as removed
  else
    if (v_old ->> 'deleted_at') is null and (v_row ->> 'deleted_at') is not null then
      v_action := 'removed';
    elsif (v_old ->> 'deleted_at') is not null and (v_row ->> 'deleted_at') is null then
      v_action := 'restored';
    else
      select coalesce(array_agg(k order by k), '{}') into v_fields
      from (
        select key as k from jsonb_each(app_record_editable_fields(v_row)) n
        where n.value is distinct from (app_record_editable_fields(v_old) -> n.key)
        union
        select key from jsonb_each(app_record_editable_fields(v_old)) o
        where not (app_record_editable_fields(v_row) ? o.key)
      ) d;
      v_action := case when cardinality(v_fields) > 0 then 'edited' else null end;
      -- 0180: what each field was before and after, so the history reads "Dra. Reyes → Dra. Reyes Maria" and the edit can
      -- be reverted. A value longer than 2000 characters is not copied (marked omitted): the line then names the field only.
      if v_action = 'edited' then
        select jsonb_object_agg(f, case
                 when length(coalesce(v_old ->> f, '')) > 2000 or length(coalesce(v_row ->> f, '')) > 2000
                   then jsonb_build_object('omitted', true)
                 else jsonb_build_object('old', coalesce(v_old -> f, 'null'::jsonb), 'new', coalesce(v_row -> f, 'null'::jsonb))
               end)
          into v_values
        from unnest(v_fields) as f;
      end if;
    end if;
  end if;
  if v_action is null then
    return null;
  end if;
  -- An account being deleted: the clean-up of its rows (names, foreign keys) is not an edit of the record.
  if tg_op = 'UPDATE' and v_action = 'edited' and current_app_user_id() is not null and v_actor is null then
    return null;
  end if;

  -- Who. The owner first; then where the row came from (a vet business, a shared link); then family; else the system
  -- (a background job, or a write with no signed-in person).
  if v_actor is not null and v_actor = v_owner then
    v_kind := 'owner';
  elsif (v_row ->> 'added_by_provider_id') is not null
        and (tg_op = 'INSERT' or v_actor is distinct from v_owner)
        and not (v_actor is not null and app_user_has_pet_family(v_pet_id)) then
    v_kind := 'vet';
    v_provider := (v_row ->> 'added_by_provider_id')::int;
  elsif coalesce((v_row ->> 'via_record_link')::boolean, false) and not (v_actor is not null and app_user_has_pet_family(v_pet_id)) then
    v_kind := 'shared_link';
    v_actor_lbl := left(btrim(v_row ->> 'external_author_name'), 120);
  elsif v_actor is not null and app_user_has_pet_family(v_pet_id) then
    v_kind := 'family';
  elsif v_actor is not null and (v_row ->> 'administered_by_provider_id') is not null then
    v_kind := 'vet';
    v_provider := (v_row ->> 'administered_by_provider_id')::int;
  else
    v_kind := 'system';
  end if;

  insert into pet_record_changes (
    pet_id, record_type, record_id, action, actor_user_id, actor_kind, actor_provider_id, actor_label, record_label,
    changed_fields, changed_values
  ) values (
    v_pet_id, v_type, (v_row ->> 'id')::int, v_action, v_actor, v_kind, v_provider, nullif(v_actor_lbl, ''),
    nullif(v_label, ''), v_fields, v_values
  );
  return null;
end
$$;

revoke execute on function app_record_change_log() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_record_change_log() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_record_change_log() to pawpi_app;

-- ── 3. revert one edit ───────────────────────────────────────────────────────────────────────────────────────
-- Answers 'reverted', or why nothing changed: 'not_found' (no such change the caller can read, or no row the caller may
-- update), 'not_revertable' (not an edit, no values, a value omitted, or a kind of record that is not reverted from here),
-- 'record_gone' (removed since), 'vet_entry' (a vet added it: only they correct it), 'changed_since' (edited again since).
create or replace function app_record_change_revert(p_change_id bigint)
returns text
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_change  pet_record_changes%rowtype;
  v_table   text;
  v_cur     jsonb;
  v_patch   jsonb := '{}'::jsonb;
  v_sets    text;
  v_f       text;
  v_count   integer;
begin
  select * into v_change from pet_record_changes where id = p_change_id;
  if not found then
    return 'not_found';
  end if;
  v_table := case v_change.record_type
    when 'allergy' then 'pet_allergies'
    when 'condition' then 'pet_conditions'
    when 'surgery' then 'pet_surgeries'
    when 'lab_result' then 'pet_lab_results'
    when 'vet_note' then 'vet_notes'
    when 'vaccination' then 'pet_vaccinations'
    when 'medication' then 'pet_medications'
    when 'medical_profile' then 'pet_medical_profiles'
  end; -- documents are not reverted: their file may be gone
  if v_table is null or v_change.action <> 'edited' or v_change.changed_values is null
     or cardinality(v_change.changed_fields) = 0 then
    return 'not_revertable';
  end if;
  foreach v_f in array v_change.changed_fields loop
    if not (v_change.changed_values ? v_f) or not (v_change.changed_values -> v_f ? 'old') then
      return 'not_revertable';
    end if;
  end loop;

  execute format('select to_jsonb(t) from %I t where t.id = $1', v_table) into v_cur using v_change.record_id;
  if v_cur is null or (v_cur ->> 'pet_id')::int is distinct from v_change.pet_id or (v_cur ->> 'deleted_at') is not null then
    return 'record_gone';
  end if;
  if (v_cur ->> 'added_by_provider_id') is not null or coalesce((v_cur ->> 'via_record_link')::boolean, false) then
    return 'vet_entry';
  end if;
  foreach v_f in array v_change.changed_fields loop
    if coalesce(v_cur -> v_f, 'null'::jsonb) is distinct from coalesce(v_change.changed_values -> v_f -> 'new', 'null'::jsonb) then
      return 'changed_since';
    end if;
    v_patch := v_patch || jsonb_build_object(v_f, v_change.changed_values -> v_f -> 'old');
  end loop;

  -- Each column takes its old value, typed by the table's own row type (jsonb_populate_record), never by string building.
  select string_agg(format('%I = (jsonb_populate_record(null::%I, $1)).%I', f, v_table, f), ', ')
    into v_sets
  from unnest(v_change.changed_fields) as f;
  execute format('update %I set %s where id = $2', v_table, v_sets) using v_patch, v_change.record_id;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return 'not_found';
  end if;
  return 'reverted';
end
$$;

revoke execute on function app_record_change_revert(bigint) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_record_change_revert(bigint) from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_record_change_revert(bigint) to pawpi_app;
