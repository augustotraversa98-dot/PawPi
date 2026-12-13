-- 0209_vet_rx_registry_ready.sql
-- Make vet prescriptions ready for SENASA's electronic veterinary prescription (RVE, "receta veterinaria
-- electrónica") in SIGTRAZAVET (Resolución SENASA 654/2026, B.O. 21-07-2026). SENASA has NOT published an API
-- yet, so this migration stores what the resolution says an RVE carries, plus a submission log the app's registry
-- adapter writes to (anything/apps/web/src/lib/vetRx/). When the official spec lands, only the adapter changes.
-- Plan + assumptions: docs/sigtrazavet-readiness.md.
--
--   1. prescriptions gains the RVE fields, all NULLABLE (every existing row and read/write path is unchanged):
--        rx_uid                 PawPi's own unique, stable prescription id (UUID). Used as the idempotency key when
--                               sending to the registry, and printed on the prescription. NOT the official code.
--        rve_type               which of the four RVE kinds in Art. 18 (companion / acquisition / treatment /
--                               acquisition_treatment). PawPi is pet-first, so 'companion' is the common case.
--        valid_until            expiry (Art. 18: 30 days companion + combined, 45 days acquisition).
--        diagnosis              free text (the human e-Rx rules, Res. MS 2214/2025, require it; SENASA does not say).
--        product_*              the product: SENASA registration number ("certificado"), GTIN barcode, lot,
--                               presentation, active ingredient. Res. 654 names "productos" and "presentaciones";
--                               the identifier SENASA will key on is UNKNOWN, so we keep both GTIN and registration.
--        owner_doc_type/number  the owner's ID: DNI, CUIT or passport for foreigners (Art. 18 d).
--        prescriber_*           the vet's matrícula (licence number + issuing jurisdiction) and CUIT. A snapshot at
--                               issue time, because a prescription must show who signed it then. The vet logs in
--                               to SIGTRAZAVET with CUIT + Clave Fiscal (Art. 17).
--        renspa, animal_count,  for production animals and horses (Art. 18 a-c). Optional; kept so a vet who also
--        withdrawal_period      treats horses is not blocked.
--      prescriptions stays APPEND-ONLY (0053): no UPDATE policy is added. A wrong prescription is cancelled and
--      re-issued, which is what a registry with official codes needs anyway.
--
--   2. prescription_registry_submissions: one row per prescription per registry per mode, holding the status of the
--      hand-off (queued → submitted → accepted / rejected / error, then cancel_requested → cancelled), the official
--      code SENASA returns (the CUVE, "Código Único de Verificación Electrónica") in external_id, the exact payload
--      sent and the raw response. mode separates the mock client from the real one, so a test code never blocks a
--      real submission. RLS: the owner reads their own rows; active staff of the prescribing provider read, insert
--      and update them (reusing 0053's app_staff_of_rx_provider). No delete: it is an audit trail.
--
-- No new functions (so no new EXECUTE grants). Idempotent (IF NOT EXISTS / drop-if-exists).
-- Hand-applied to Supabase after merge; supabase/verify_0209.sql reads all PASS afterwards.

-- ── 1. prescriptions: RVE fields ─────────────────────────────────────────────────
alter table prescriptions add column if not exists rx_uid uuid not null default gen_random_uuid();
alter table prescriptions add column if not exists rve_type text;
alter table prescriptions add column if not exists valid_until timestamptz;
alter table prescriptions add column if not exists diagnosis text;
alter table prescriptions add column if not exists product_senasa_reg text;
alter table prescriptions add column if not exists product_gtin text;
alter table prescriptions add column if not exists product_lot text;
alter table prescriptions add column if not exists product_presentation text;
alter table prescriptions add column if not exists active_ingredient text;
alter table prescriptions add column if not exists owner_doc_type text;
alter table prescriptions add column if not exists owner_doc_number text;
alter table prescriptions add column if not exists prescriber_license_number text;
alter table prescriptions add column if not exists prescriber_license_jurisdiction text;
alter table prescriptions add column if not exists prescriber_cuit text;
alter table prescriptions add column if not exists renspa text;
alter table prescriptions add column if not exists animal_count integer;
alter table prescriptions add column if not exists withdrawal_period text;

create unique index if not exists uq_prescriptions_rx_uid on prescriptions (rx_uid);

alter table prescriptions drop constraint if exists prescriptions_rve_type_check;
alter table prescriptions add constraint prescriptions_rve_type_check check (
  rve_type is null or rve_type = any (array['companion','acquisition','treatment','acquisition_treatment']::text[])
);
alter table prescriptions drop constraint if exists prescriptions_owner_doc_type_check;
alter table prescriptions add constraint prescriptions_owner_doc_type_check check (
  owner_doc_type is null or owner_doc_type = any (array['dni','cuit','passport']::text[])
);
-- GTIN-8/12/13/14 digits only (the check digit is validated in the app, lib/vetRx/rve.js).
alter table prescriptions drop constraint if exists prescriptions_product_gtin_check;
alter table prescriptions add constraint prescriptions_product_gtin_check check (
  product_gtin is null or product_gtin ~ '^([0-9]{8}|[0-9]{12,14})$'
);
-- CUIT is 11 digits (check digit validated in the app).
alter table prescriptions drop constraint if exists prescriptions_prescriber_cuit_check;
alter table prescriptions add constraint prescriptions_prescriber_cuit_check check (
  prescriber_cuit is null or prescriber_cuit ~ '^[0-9]{11}$'
);
alter table prescriptions drop constraint if exists prescriptions_animal_count_check;
alter table prescriptions add constraint prescriptions_animal_count_check check (
  animal_count is null or animal_count between 1 and 1000000
);
alter table prescriptions drop constraint if exists prescriptions_rve_text_len;
alter table prescriptions add constraint prescriptions_rve_text_len check (
  coalesce(length(diagnosis), 0) <= 2000
  and coalesce(length(product_senasa_reg), 0) <= 64
  and coalesce(length(product_lot), 0) <= 64
  and coalesce(length(product_presentation), 0) <= 200
  and coalesce(length(active_ingredient), 0) <= 200
  and coalesce(length(owner_doc_number), 0) <= 32
  and coalesce(length(prescriber_license_number), 0) <= 32
  and coalesce(length(prescriber_license_jurisdiction), 0) <= 64
  and coalesce(length(renspa), 0) <= 32
  and coalesce(length(withdrawal_period), 0) <= 200
);

-- ── 2. prescription_registry_submissions ─────────────────────────────────────────
create table if not exists prescription_registry_submissions (
  id               integer generated by default as identity primary key,
  prescription_id  integer not null references prescriptions(id) on delete cascade,
  provider_id      integer not null references providers(id) on delete cascade,
  owner_user_id    integer not null references user_profiles(id) on delete cascade,
  registry         text not null default 'sigtrazavet',
  mode             text not null,
  status           text not null default 'queued',
  idempotency_key  uuid not null,
  external_id      text,
  payload          jsonb not null,
  response         jsonb,
  error_code       text,
  error_message    text,
  attempts         integer not null default 0,
  submitted_at     timestamptz,
  accepted_at      timestamptz,
  cancelled_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint prescription_registry_submissions_registry_check
    check (registry = any (array['sigtrazavet']::text[])),
  constraint prescription_registry_submissions_mode_check
    check (mode = any (array['mock','live']::text[])),
  constraint prescription_registry_submissions_status_check
    check (status = any (array['queued','submitted','accepted','rejected','error','cancel_requested','cancelled']::text[])),
  constraint prescription_registry_submissions_text_len
    check (coalesce(length(external_id), 0) <= 128
       and coalesce(length(error_code), 0) <= 64
       and coalesce(length(error_message), 0) <= 2000),
  constraint prescription_registry_submissions_one_per_mode unique (prescription_id, registry, mode)
);

create index if not exists idx_prescription_registry_submissions_rx
  on prescription_registry_submissions (prescription_id);
create index if not exists idx_prescription_registry_submissions_owner
  on prescription_registry_submissions (owner_user_id);
create index if not exists idx_prescription_registry_submissions_provider
  on prescription_registry_submissions (provider_id);
create index if not exists idx_prescription_registry_submissions_external
  on prescription_registry_submissions (registry, external_id) where external_id is not null;

alter table prescription_registry_submissions enable row level security;
alter table prescription_registry_submissions force row level security;

-- Owner: read the status/code of their own pets' prescriptions. Never writes.
drop policy if exists prescription_registry_submissions_owner_read on prescription_registry_submissions;
create policy prescription_registry_submissions_owner_read on prescription_registry_submissions
  for select
  using (owner_user_id = current_app_user_id());

-- Provider staff of the PRESCRIBING provider: read, create and update the hand-off row. The row's provider and
-- owner must be the prescription's own (the subquery runs under the caller's RLS: prescriptions_provider_read).
drop policy if exists prescription_registry_submissions_provider_read on prescription_registry_submissions;
create policy prescription_registry_submissions_provider_read on prescription_registry_submissions
  for select
  using (app_staff_of_rx_provider(prescription_id));

drop policy if exists prescription_registry_submissions_provider_insert on prescription_registry_submissions;
create policy prescription_registry_submissions_provider_insert on prescription_registry_submissions
  for insert
  with check (
    app_staff_of_rx_provider(prescription_id)
    and exists (
      select 1 from prescriptions p
      where p.id = prescription_registry_submissions.prescription_id
        and p.provider_id = prescription_registry_submissions.provider_id
        and p.owner_user_id = prescription_registry_submissions.owner_user_id
    )
  );

drop policy if exists prescription_registry_submissions_provider_update on prescription_registry_submissions;
create policy prescription_registry_submissions_provider_update on prescription_registry_submissions
  for update
  using (app_staff_of_rx_provider(prescription_id))
  with check (
    app_staff_of_rx_provider(prescription_id)
    and exists (
      select 1 from prescriptions p
      where p.id = prescription_registry_submissions.prescription_id
        and p.provider_id = prescription_registry_submissions.provider_id
        and p.owner_user_id = prescription_registry_submissions.owner_user_id
    )
  );
-- NO delete policy: the hand-off log is an audit trail (Art. 14: everything entered is a sworn declaration).
