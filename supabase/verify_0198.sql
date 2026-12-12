-- Verification for migration 0198 (media-incoming staging bucket for direct-to-storage uploads).
-- Run in the Supabase SQL editor AFTER applying 0198. EVERY row should read PASS.
with b as (select * from storage.buckets where id = 'media-incoming')
select 1 as ord, 'bucket present: media-incoming' as check_name,
       (select count(*) from b)::text as detail,
       case when (select count(*) from b) = 1 then 'PASS' else 'FAIL' end as status
union all
select 2, 'bucket is private', coalesce((select public from b)::text, '(missing)'),
       case when (select public from b) is false then 'PASS' else 'FAIL' end
union all
select 3, 'size limit 45 MB', coalesce((select file_size_limit from b)::text, '(missing)'),
       case when (select file_size_limit from b) = 47185920 then 'PASS' else 'FAIL' end
union all
select 4, 'allowed types: 13, includes video/mp4, no text/html',
       coalesce((select array_length(allowed_mime_types, 1) from b)::text, '(missing)'),
       case when (select array_length(allowed_mime_types, 1) = 13
                     and 'video/mp4' = any(allowed_mime_types)
                     and not ('text/html' = any(allowed_mime_types)) from b) then 'PASS' else 'FAIL' end
union all
select 5, 'no storage.objects policy mentions media-incoming',
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
          and (coalesce(qual, '') || coalesce(with_check, '')) like '%media-incoming%')::text,
       case when (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
          and (coalesce(qual, '') || coalesce(with_check, '')) like '%media-incoming%') = 0 then 'PASS' else 'FAIL' end
order by ord;
