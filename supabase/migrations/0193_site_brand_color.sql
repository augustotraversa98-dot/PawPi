-- 0193_site_brand_color.sql — PawPi Sites: the business's own brand colour.
--
-- Many vets and pet businesses have no website, and the ones that do have their own colours. A PawPi Site is the
-- business's own public page (/sitio/<slug>), so its hero and main buttons can use the business's colour instead of
-- PawPi coral. The colour is filled in by the onboarding import (read from the business's old website, or said out
-- loud) and the business accepts or changes it before the site goes live. The PawPi frame (footer, "made with PawPi")
-- keeps the PawPi palette; text on the colour is always PawPi cream or brown, picked for contrast in code.
--
-- One nullable column on provider_sites (0173). NULL = the theme's PawPi colour, as before. No new table, no new
-- function, no grant change: 0173's RLS policies already cover every column of the row.
--
-- HAND-APPLIED (house pattern), then supabase/verify_0193.sql (every row PASS). Until then the code degrades: the site
-- reads the colour through to_jsonb (absent → NULL) and a colour save answers "not available yet".

alter table provider_sites add column if not exists brand_color text;

alter table provider_sites drop constraint if exists provider_sites_brand_color_check;
alter table provider_sites add constraint provider_sites_brand_color_check
  check (brand_color is null or brand_color ~ '^#[0-9a-f]{6}$');
