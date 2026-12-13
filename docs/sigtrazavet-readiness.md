# SENASA SIGTRAZAVET: electronic vet prescriptions (RVE) readiness

Status (2026-12-13): PawPi stores everything an RVE needs and has a pluggable registry adapter with a mock client.
The real SIGTRAZAVET client is a stub, because **SENASA has not published an API, schema or auth method**.
When it does, the work is confined to `anything/apps/web/src/lib/vetRx/registry.js` (`createLiveSigtrazavetClient`).

## 1. What the rule says

**Resolución SENASA 654/2026** (RESOL-2026-654-APN-PRES#SENASA), signed 20-07-2026, published in the Boletín Oficial
21-07-2026, in force on publication.

- Creates **SIGTRAZAVET**, SENASA's traceability system for veterinary products and active ingredients (import,
  manufacture, fractioning, distribution, sale, storage, prescription, possession).
- Actors are identified through **ARCA by CUIT**, and log in with **CUIT/CUIL + Clave Fiscal** (Arts. 3, 6, 17).
- **RVE (receta veterinaria electrónica)** is mandatory to prescribe, buy and administer products for food animals,
  horses and **dogs and cats** (Art. 17). Only a vet issues it, in SIGTRAZAVET. It progressively replaces the paper
  pad of Res. SENASA 11/2025 Art. 38, on a schedule SENASA sets.
- Every RVE gets a **CUVE** (Código Único de Verificación Electrónica), assigned automatically (Art. 18 e).
- Four RVE types (Art. 18):

| Type (PawPi `rve_type`) | Valid | Must carry |
|---|---|---|
| a. Adquisición (`acquisition`) | 45 days | RENSPA, species, products, presentations, quantities |
| b. Tratamiento (`treatment`) | not stated (does not authorise purchase) | RENSPA, species + category, individual ID if any, number treated, linked acquisition RVE, products, presentations, quantities, dose, frequency, duration, route, withdrawal period |
| c. Adquisición y tratamiento (`acquisition_treatment`) | 30 days | (b) plus the animals to treat |
| d. Animales de compañía (`companion`) | 30 days | owner name + DNI / CUIT / passport, species, breed, age, animal name, products, dose, frequency, duration, route |

- **Own kit (botiquín)**: for dogs and cats treated with the vet's own declared kit, no RVE; record the visit in the
  clinical record and the withdrawal in SIGTRAZAVET (Arts. 10, 20).
- Dispensers may only sell prescription products against a valid RVE and must enter its number (Art. 11).
- Until SIGTRAZAVET issues RVEs, they go through **SIGTrámites** (Art. 25). Rollout stages are set by later
  Dirección Nacional de Sanidad Animal dispositions (Arts. 16, 27).
- Note: the Colegio de Veterinarios de la Provincia de Buenos Aires notice (24-07-2026) quotes 60 days for the
  purchase RVE; the resolution text says 45. We follow the resolution.

Sources: [Boletín Oficial](https://www.boletinoficial.gob.ar/detalleAviso/primera/344632/20260721),
[argentina.gob.ar news](https://www.argentina.gob.ar/noticias/sigtrazavet-nuevo-sistema-para-fortalecer-la-trazabilidad-de-los-productos-veterinarios),
[CVPBA](https://cvpba.org/nuevas-normativas-de-trazabilidad-y-emision-de-rev-senasa/).

## 2. How the human e-prescription works (the likely template)

Ley 27.553 (2020) allowed electronic prescriptions; **Res. MS 2214/2025** set the current model:

- Prescriptions only through platforms registered in **ReNaPDiS** (Registro Nacional de Plataformas Digitales
  Sanitarias). Each registered platform and repository gets an ID from DNSISA.
- Prescriber validated against **REFEPS** (federal registry of health professionals), with their Licencia Sanitaria
  Federal, matrícula and jurisdiction; controlled drugs also check jurisdictional authorisation.
- Each prescription has a **CUIR** (Clave Única de Identificación de Receta): platform ID (4) + repository ID (4) +
  jurisdiction (2) + type/subtype (4) + prescription group (up to 25) + item number (2). Plus a barcode or QR.
- Exchange format **HL7 FHIR**, terminology **SNOMED CT** (Argentine edition), coverage checked against PUCO.
- Repositories report to a central repository (date, prescriber, patient CUIL, CUIR, transaction ID).
- Platforms had 45 days to adapt; repositories keep records at least 3 years.

What this suggests for SENASA (guesses, not facts): SENASA might also certify third-party platforms and hand them a
prefix for codes, and might use FHIR-like documents. Because the vet logs in with Clave Fiscal, a direct integration
will probably go through ARCA web-service auth (WSAA certificate + token/sign) or a per-vet delegation.

Source: [Res. MS 2214/2025](https://www.argentina.gob.ar/normativa/nacional/norma-415349/texto).

## 3. What PawPi has now

- **Migration 0209** (`supabase/migrations/0209_vet_rx_registry_ready.sql`, verify: `supabase/verify_0209.sql`):
  - `prescriptions` gains nullable RVE columns: `rx_uid` (PawPi's unique id, also the idempotency key), `rve_type`,
    `valid_until`, `diagnosis`, `product_senasa_reg`, `product_gtin`, `product_lot`, `product_presentation`,
    `active_ingredient`, `owner_doc_type`, `owner_doc_number`, `prescriber_license_number`,
    `prescriber_license_jurisdiction`, `prescriber_cuit`, `renspa`, `animal_count`, `withdrawal_period`.
    Still append-only (no UPDATE policy): a wrong prescription is cancelled and re-issued.
  - `prescription_registry_submissions`: one row per prescription per registry per mode, with status
    (`queued → submitted → accepted | rejected | error`, then `cancel_requested → cancelled`), `external_id` (the CUVE),
    the exact `payload` sent and the raw `response`. RLS: owner reads; staff of the prescribing provider read, insert,
    update; nobody deletes.
- **`lib/vetRx/rve.js`**: types, validity per type, required fields per type, GTIN / CUIT / DNI validators,
  `parseRveInput`, `missingForRegistry`, and `buildRvePayload` → PawPi's neutral document `pawpi.rve.v1`.
- **`lib/vetRx/registry.js`**: the adapter interface (`submit`, `getStatus`, `cancel`), the **mock client** and the
  **live stub**, selected by the flag `SIGTRAZAVET_MODE`.
- **API**
  - `POST /api/providers/:id/pets/:petId/prescriptions` accepts the RVE fields (validated; `400 invalid_rve`).
  - `GET` the same path returns `registry.mode`, per-prescription submission status, and the vet's last matrícula
    and CUIT (`prescriberDefaults`) so they are typed once.
  - `GET|POST /api/providers/:id/prescriptions/:rxId/registry` with `action: submit | refresh | cancel`.
  - The owner's `GET /api/prescriptions` adds `senasa_code` once accepted.
- **Business panel**: a Prescriptions card on the clinical record (`PrescriptionsCard.jsx`, EN + ES) to issue,
  cancel and, when the flag is on, "Send to SENASA" with the missing fields listed.
- **App**: the owner's Vet Record shows presentation, lot, valid-until, vet licence and the SENASA code.
- **Landing**: `/negocios/receta-veterinaria-senasa` (EN + ES).

## 4. The flag

| `SIGTRAZAVET_MODE` | Behaviour |
|---|---|
| unset / `off` | Default and production today. No "Send to SENASA" button. Prescriptions still store the RVE fields. |
| `mock` | Fake codes `MOCK-xxxxxxx`, idempotent per prescription. Refused in production unless `SIGTRAZAVET_ALLOW_MOCK_IN_PROD=1`. |
| `live` | Calls `createLiveSigtrazavetClient`; today returns `501 registry_not_implemented`. |

Mock and live rows are kept apart (`mode` column), so a mock code never blocks or masquerades as a real one.

## 5. When SENASA publishes the spec

1. Fill in `createLiveSigtrazavetClient` in `lib/vetRx/registry.js`: endpoint, auth (store certs/tokens as env
   secrets, never in the repo), and the mapping `pawpi.rve.v1` → SENASA's schema (keep the raw response).
2. If SENASA needs a field we don't store, add a nullable column in a new migration and a line in
   `RVE_REQUIRED` + the panel form. If it keys products on something other than GTIN / registration, same.
3. If SENASA certifies platforms (like ReNaPDiS), PawPi registers once and keeps its platform ID in env.
4. Test against SENASA's sandbox with `SIGTRAZAVET_MODE=live` on staging, then flip production.

## 6. Unknowns to watch

- API existence, transport (REST / SOAP), auth (WSAA? OAuth? per-vet delegation?) and sandbox.
- Field names, product identifier (SENASA certificate number vs GTIN), whether lot is required at prescription time.
- Whether third-party platforms must be certified, and CUVE format.
- Whether matrícula is checked against a registry (the resolution only names CUIT).
- Rollout dates per stage and per species.
