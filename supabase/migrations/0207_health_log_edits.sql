-- 0207_health_log_edits.sql
-- Registrar > Historial: a log can be corrected in place, and says when it was last edited (and by whom).
--
-- WHY
--   Tats, Dec 2026 (build 50): "Now we can only add a note, but it would be good if we can just go in there and actually
--   change it. In case people make mistakes, we should make sure we write down in there last edit at this day at X date
--   and time." The history already lets the owner add a note or delete an entry; now the entry's own fields (time, meal,
--   amount, minutes, weight…) can be changed, and the entry shows "Última edición: <date> <time>".
--
-- WHAT
--   On the 8 tables the history lists (health_food_logs, health_walk_logs, health_poo_logs, health_pee_logs,
--   health_vomit_logs, health_weight_logs, health_mobility_logs, health_general_checks):
--   • edited_at          when a person last changed the entry itself (null: never edited);
--   • edited_by_user_id  who did (user_profiles.id; set null when that account is deleted).
--   Both are stamped by a BEFORE UPDATE trigger from the request identity (current_app_user_id()), only when something
--   other than the note or the bookkeeping changed. A note is an addition, not a correction, so adding or editing one
--   does not move "last edited". The app never sends them and cannot set them: an UPDATE that tries keeps the old values
--   (clearing edited_by_user_id stays allowed, for the account deletion's ON DELETE SET NULL).
--   Rows changed with no identity (admin SQL, a data migration such as 0164) are not stamped.
--
-- WHY NOT pet_record_changes (0176/0180)
--   That log covers the nine clinical tables (allergies, vaccines, vet notes…) with a closed record_type list and a
--   backfill per type. The everyday logs only need "last edited", which two columns on the row answer without a join.
--
-- RULES
--   • No new table, policy or grant on a table: the columns ride each table's existing RLS (owner + family may UPDATE,
--     0049 / 0139). edited_by_user_id gets an index (FK covering index, Supabase advisor).
--   • app_stamp_log_edit(): SECURITY INVOKER, pinned search_path, EXECUTE revoked from PUBLIC / anon / authenticated and
--     granted to pawpi_app (TEMPLATE.sql §2).
--
-- ADDITIVE and IDEMPOTENT. The server deployed before this migration ignores the columns; the new server edits entries
-- without it too and only shows "last edited" once it is applied.
-- HAND-APPLIED after merge; then run supabase/verify_0207.sql (every row PASS).

create or replace function app_stamp_log_edit()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_skip text[] := array[
    'id', 'pet_id', 'owner_user_id', 'notes', 'created_at', 'updated_at',
    'logged_by_user_id', 'logged_by_known', 'edited_at', 'edited_by_user_id'
  ];
begin
  -- Only the database writes these two. Clearing the author is allowed: that is the FK's ON DELETE SET NULL when the
  -- account is deleted (same contract as logged_by_user_id, 0144).
  new.edited_at := old.edited_at;
  if new.edited_by_user_id is not null then
    new.edited_by_user_id := old.edited_by_user_id;
  end if;
  if current_app_user_id() is not null
     and (to_jsonb(new) - v_skip) is distinct from (to_jsonb(old) - v_skip) then
    new.edited_at := now();
    new.edited_by_user_id := current_app_user_id();
  end if;
  return new;
end;
$$;

revoke execute on function app_stamp_log_edit() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_stamp_log_edit() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_stamp_log_edit() to pawpi_app;

do $$
declare
  t text;
  log_tables text[] := array[
    'health_food_logs',
    'health_walk_logs',
    'health_poo_logs',
    'health_pee_logs',
    'health_vomit_logs',
    'health_weight_logs',
    'health_mobility_logs',
    'health_general_checks'
  ];
begin
  foreach t in array log_tables loop
    execute format('alter table %I add column if not exists edited_at timestamptz', t);
    execute format(
      'alter table %I add column if not exists edited_by_user_id integer references user_profiles(id) on delete set null', t);
    execute format('create index if not exists %I on %I (edited_by_user_id)', 'idx_' || t || '_edited_by', t);
    execute format('comment on column %I.edited_at is %L', t,
      'When a person last changed this entry (not its note), stamped by app_stamp_log_edit() (0207). Null: never edited.');
    execute format('drop trigger if exists trg_stamp_log_edit on %I', t);
    execute format('create trigger trg_stamp_log_edit before update on %I for each row execute function app_stamp_log_edit()', t);
  end loop;
end
$$;
