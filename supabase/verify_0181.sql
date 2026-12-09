-- Verification for migration 0181 (daily carousel slots: 1 photo + 1 video a day, up to 4 when lucky).
-- Run in the Supabase SQL editor AFTER applying 0181. EVERY row should read PASS.
-- Safe to run before 0181 too (the migration workflow does): it then reads FAIL, never errors.
with checks as (
  select 1 as ord, 'posts.daily_slot exists, smallint, NOT NULL, default 1' as check_name,
         coalesce((select data_type||' / nullable='||is_nullable||' / default='||coalesce(column_default,'none')
                   from information_schema.columns
                   where table_schema='public' and table_name='posts' and column_name='daily_slot'), 'missing') as detail,
         case when exists (
           select 1 from information_schema.columns
           where table_schema='public' and table_name='posts' and column_name='daily_slot'
             and data_type='smallint' and is_nullable='NO' and column_default like '1%'
         ) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'CHECK daily_slot between 1 and 4',
         count(*)::text||' / 1',
         case when count(*)=1 then 'PASS' else 'FAIL' end
  from pg_constraint
  where conrelid='public.posts'::regclass and conname='posts_daily_slot_check' and contype='c'

  union all
  select 3, 'new per-author-per-pet-per-day-per-slot index is UNIQUE + partial on is_daily_update',
         coalesce((select case when indexdef ilike '%unique%' and indexdef ilike '%is_daily_update%'
                                 and indexdef ilike '%daily_slot%'
                          then 'unique+partial+slot' else 'wrong' end
                   from pg_indexes where schemaname='public'
                     and indexname='idx_posts_daily_slot_per_author_per_pet_per_day'), 'missing'),
         case when exists (
           select 1 from pg_indexes where schemaname='public'
             and indexname='idx_posts_daily_slot_per_author_per_pet_per_day'
             and indexdef ilike '%unique%' and indexdef ilike '%is_daily_update%'
             and indexdef ilike '%daily_slot%'
         ) then 'PASS' else 'FAIL' end

  union all
  select 4, 'old one-per-author-per-pet-per-day index is gone',
         count(*)::text||' / 0',
         case when count(*)=0 then 'PASS' else 'FAIL' end
  from pg_indexes
  where schemaname='public' and indexname='idx_posts_one_daily_per_author_per_pet_per_day'

  union all
  select 5, 'no daily row outside slots 1..4',
         count(*)::text||' / 0',
         case when count(*)=0 then 'PASS' else 'FAIL' end
  -- to_jsonb(p) reads daily_slot without naming the column, so this file also runs (and reads FAIL on
  -- checks 1-4) BEFORE 0181 is applied: the approval workflow runs verify first to tell "not applied yet".
  from posts p
  where p.is_daily_update = true
    and coalesce((to_jsonb(p) ->> 'daily_slot')::int, 1) not between 1 and 4

  union all
  select 6, 'posts still ENABLE + FORCE row level security',
         (select relrowsecurity::text||'/'||relforcerowsecurity::text from pg_class where oid='public.posts'::regclass),
         case when (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.posts'::regclass)
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
