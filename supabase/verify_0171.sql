-- verify_0171.sql — run right after 0171_reset_meal_walk_urgent.sql in the Supabase SQL editor.
-- Every row must read PASS.
with live as (
  select * from routines where deleted_at is null
)
select 1 as ord,
       'no live meal/walk routine is still urgent' as check_name,
       count(*)::text || ' still urgent' as detail,
       case when count(*) = 0 then 'PASS' else 'FAIL' end as status
from live
where routine_type in ('feeding', 'walk') and time_sensitive is true
union all
select 2,
       'no meal/walk schedule item is still urgent',
       count(*)::text || ' routine(s) with an urgent item',
       case when count(*) = 0 then 'PASS' else 'FAIL' end
from live
where routine_type in ('feeding', 'walk')
  and (jsonb_path_exists(coalesce(feeding_schedule, '[]'::jsonb), '$[*] ? (@.timeSensitive == true)')
       or jsonb_path_exists(coalesce(walk_schedule, '[]'::jsonb), '$[*] ? (@.timeSensitive == true)'))
order by ord;
