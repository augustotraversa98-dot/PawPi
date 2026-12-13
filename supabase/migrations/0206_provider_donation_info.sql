-- 0206_provider_donation_info.sql — a shelter's own bank-transfer donation details.
--
-- "Donar a este lugar" on an adoption pet page now offers up to two ways to give:
--   • Mercado Pago — the donor picks an amount and pays through the shelter's connected Mercado Pago account.
--     PawPi takes NO commission on a donation (payments/mercadopago.js). Needs no column: it is shown when the
--     shelter has connected Mercado Pago.
--   • Bank transfer — the alias, CBU or CVU the shelter types in its panel (Adopción → Donaciones), shown with a
--     copy button. That is this column.
--
-- One nullable text column on providers. NULL = no transfer details (the option is hidden). No new table, no new
-- function, no grant change: providers' existing RLS policies already cover every column of the row.
--
-- HAND-APPLIED (house pattern), then supabase/verify_0206.sql (every row PASS). Until then the code degrades: the
-- app reads it through to_jsonb (absent → NULL, so only Mercado Pago shows) and a save answers "not available yet".

alter table providers add column if not exists donation_info text;

alter table providers drop constraint if exists providers_donation_info_check;
alter table providers add constraint providers_donation_info_check
  check (donation_info is null or char_length(donation_info) <= 300);
