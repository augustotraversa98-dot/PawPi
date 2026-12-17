-- Undo for migration 0223. Leaves the unaccent extension installed (shared infrastructure; harmless if unused)
-- but drops the wrapper so the app can no longer call it.
drop function if exists app_unaccent(text);
