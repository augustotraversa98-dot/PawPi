-- 0198: the private staging bucket for direct-to-storage uploads (anything/apps/web/src/app/api/utils/directUpload.js).
--
-- The app PUTs a file straight to Supabase Storage through a one-object signed URL into `media-incoming`; the server
-- then checks what was really stored (type, size, a video's length) and MOVES it to `media` or `media-private`. Nothing
-- here is ever served: the bucket is private, and only the service role (server) reads, moves or deletes in it.
--   file_size_limit 45 MB      = MAX_VIDEO_UPLOAD_BYTES (uploadValidation.js); smaller per-type caps are checked on complete
--   allowed_mime_types         = uploadValidation.js ALLOWED_UPLOAD_MIME + ALLOWED_VIDEO_MIME
-- No storage.objects policy is added: signed upload URLs and the service role do not need one, and no app user may
-- list or read this bucket.
--
-- Guarded: the integration harness (plain Postgres) has no storage schema, so this is a no-op there.
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice '0198: no storage schema here, skipped';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'media-incoming',
    'media-incoming',
    false,
    47185920,
    array[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
      'application/pdf', 'text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'video/mp4', 'video/quicktime'
    ]
  )
  on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;
end
$$;
