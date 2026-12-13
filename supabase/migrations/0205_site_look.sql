-- 0205_site_look.sql — PawPi Sites: the business's second colour and its type pair.
--
-- 0193 gave a site the business's main colour. This adds the rest of "the look", picked in the website editor:
--   • accent_color — a second colour (suggested from the main one, readable on the page): the second tone of headlines
--     and the soft cards. Text drawn in it is darkened in code until it reads (WCAG), so no pick is ever unreadable.
--   • font_pair    — one of the curated, self-hosted type pairs in src/lib/sites/fonts.js (titles + body). The list
--     only grows: the check below names every key, so a new pair ships with a new migration.
--
-- Two nullable columns on provider_sites (0173). NULL = as before (the theme's colour, Yeseva One + Lato). No new
-- table, no new function, no grant change: 0173's RLS policies already cover every column of the row.
--
-- HAND-APPLIED (house pattern), then supabase/verify_0205.sql (every row PASS). Until then the code degrades: the site
-- reads both through to_jsonb (absent → NULL) and a save of either answers "not available yet".

alter table provider_sites add column if not exists accent_color text;
alter table provider_sites add column if not exists font_pair text;

alter table provider_sites drop constraint if exists provider_sites_accent_color_check;
alter table provider_sites add constraint provider_sites_accent_color_check
  check (accent_color is null or accent_color ~ '^#[0-9a-f]{6}$');

alter table provider_sites drop constraint if exists provider_sites_font_pair_check;
alter table provider_sites add constraint provider_sites_font_pair_check
  check (font_pair is null or font_pair = any (array[
    'clasica','editorial','elegante','calida','moderna','fresca','urbana','clinica','divertida','amigable'
  ]::text[]));
