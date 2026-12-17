-- 0218: a clinic's export arrives as a zip, and an import that was cut off can be picked up again.
--
-- Additive, two nullable text columns and one index; no data changes. Needs 0212. clinic_imports already has RLS
-- forced with staff-scoped policies, and new columns fall under them and under pawpi_app's existing grants.
--
--   member_name   when the upload was a zip, which file inside it this import was read from ("clientes.csv"). The
--                 storage key still points at the zip, which is kept forever, so re-reading a row's own source means
--                 opening the zip and taking this member again.
--   content_hash  sha256 of the file's bytes. A clinic whose upload is cut off is told to send the same file again,
--                 and we continue where we stopped — matched on the CONTENT, never the name, because every system
--                 exports "clientes.csv" and next month's is a different file.

alter table clinic_imports add column if not exists member_name  text;
alter table clinic_imports add column if not exists content_hash text;

comment on column clinic_imports.content_hash is
  'sha256 of the uploaded bytes. Lets an interrupted import continue from the same file, and never matches a '
  'different month''s export that happens to carry the same filename.';

-- Finding the earlier import of the same bytes, for this business only.
create index if not exists idx_clinic_imports_content
  on clinic_imports (provider_id, content_hash)
  where content_hash is not null;
