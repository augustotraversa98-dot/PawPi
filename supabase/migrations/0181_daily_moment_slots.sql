-- 0181_daily_moment_slots.sql
-- Daily carousel: 1 photo + 1 video per author per pet per day (up to 4 items on a "lucky" day).
--
-- Until now a person could post ONE daily moment per pet per day (0103:
-- idx_posts_one_daily_per_author_per_pet_per_day). The daily moment becomes a small carousel:
-- everyone may add one photo AND one video each day (at different times), and the day's
-- randomly selected "lucky" users may add up to 4 items. The rules (which media, how many, who is
-- lucky) live in the app (anything/apps/web/src/app/api/utils/dailyAllowance.js); the database
-- only guarantees the hard ceiling and makes a double tap / race unable to create a 5th item:
--
--   • posts.daily_slot (1..4) — the item's position in the author's day for that pet. Every
--     existing row (and any row written by a route that does not set it) is slot 1, so a solo
--     owner on an old build behaves exactly as before.
--   • UNIQUE (pet_id, user_id, post_date, daily_slot) WHERE is_daily_update replaces the
--     one-per-author-per-pet-per-day index from 0103. Two concurrent posts that pick the same
--     slot collide here instead of both succeeding.
--
-- PURELY ADDITIVE on `posts` (0004; ENABLE+FORCE RLS, author-only write, 0021): one column with a
-- constant default (metadata-only, no table rewrite on PG11+), one CHECK, one index swap. No new
-- table, no new function, no policy or grant change. Idempotent (safe to run twice).
--
-- ⚠️ HAND-APPLIED after merge (Supabase SQL editor), then run supabase/verify_0181.sql — every row
-- must read PASS. Until it is applied the app keeps working: the first item of a day still posts
-- (it never names daily_slot), and a second item is answered with a friendly "not available yet"
-- instead of an error (POST /api/posts maps the old index's unique violation / the missing column).

-- ── posts.daily_slot ────────────────────────────────────────────────────────────
alter table posts
  add column if not exists daily_slot smallint not null default 1;

alter table posts
  drop constraint if exists posts_daily_slot_check;
alter table posts
  add constraint posts_daily_slot_check
  check (daily_slot between 1 and 4);

-- ── uniqueness: one row per (pet, author, day, slot) ─────────────────────────────
-- Create the new index BEFORE dropping the old one, so there is never a moment without a cap.
create unique index if not exists idx_posts_daily_slot_per_author_per_pet_per_day
  on posts (pet_id, user_id, post_date, daily_slot)
  where (is_daily_update = true);

drop index if exists idx_posts_one_daily_per_author_per_pet_per_day;
