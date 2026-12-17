-- Rollback for 0218. Drops the two columns and the index; nothing else referenced them.
drop index if exists idx_clinic_imports_content;
alter table clinic_imports drop column if exists content_hash;
alter table clinic_imports drop column if exists member_name;
