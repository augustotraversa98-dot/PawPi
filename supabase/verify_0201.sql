-- Verification for migration 0201 (per-service client cancel / reschedule switches).
-- Run AFTER applying 0201. EVERY row should read PASS. Read-only (catalog queries only).
with cols as (
  select column_name, data_type, is_nullable, column_default
  from information_schema.columns
  where table_schema = 'public' and table_name = 'provider_services'
    and column_name in ('client_can_cancel', 'client_can_reschedule')
),
checks as (
  select 1 as ord, 'provider_services.client_can_cancel is boolean NOT NULL default true' as check_name,
         coalesce(max(data_type || ' / nullable=' || is_nullable || ' / default=' || column_default)
                  filter (where column_name = 'client_can_cancel'), 'missing') as detail,
         case when bool_or(column_name = 'client_can_cancel' and data_type = 'boolean' and is_nullable = 'NO'
                           and column_default = 'true') then 'PASS' else 'FAIL' end as status
  from cols
  union all
  select 2, 'provider_services.client_can_reschedule is boolean NOT NULL default false',
         coalesce(max(data_type || ' / nullable=' || is_nullable || ' / default=' || column_default)
                  filter (where column_name = 'client_can_reschedule'), 'missing'),
         case when bool_or(column_name = 'client_can_reschedule' and data_type = 'boolean' and is_nullable = 'NO'
                           and column_default = 'false') then 'PASS' else 'FAIL' end
  from cols
  union all
  select 3, 'provider_services still has RLS enabled and forced',
         (select relrowsecurity::text || ' / ' || relforcerowsecurity::text from pg_class where oid = 'public.provider_services'::regclass),
         case when (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.provider_services'::regclass)
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'notifications accept booking_refunded (and still booking_payment_expired)',
         case when bool_or(pg_get_constraintdef(c.oid) like '%booking_refunded%') then 'type allowed' else 'type missing' end,
         case when bool_or(pg_get_constraintdef(c.oid) like '%booking_refunded%')
                   and bool_or(pg_get_constraintdef(c.oid) like '%booking_payment_expired%') then 'PASS' else 'FAIL' end
  from pg_constraint c
  where c.conrelid = 'public.notifications'::regclass and c.conname = 'notifications_type_check'
)
select ord, check_name, detail, status from checks order by ord;
