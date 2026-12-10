# RLS hardening — implementation notes

Companion to [`provider-design.md` §5](./provider-design.md) (the RLS plan). Tracks the
phased move from the app-layer chokepoint to database-enforced row-level security.

The arc (each phase is independently shippable and reversible):

- **R0 — harness.** A real-Postgres integration harness (`npm run test:integration`):
  embedded Postgres (no Docker), all migrations applied, tests run against a real `sql`.
  Proves owner-scoping + jsonb round-trips against the real engine. _(merged, PR #97)_
- **R1 — per-request identity (this note).** Make the DB aware of *who* is calling, with
  **nothing enforced yet** (still the privileged role, no policies on real tables).
- **R2 — policies + role.** Create the `pawpi_app` non-owner role and `ENABLE` + `FORCE
  ROW LEVEL SECURITY` table-group by group, each proven by an as-`pawpi_app` zero-rows test.
- **R3 — cutover.** Point prod `DATABASE_URL` at `pawpi_app` (RLS live) + cross-boundary sweep.

## R1 — per-request DB identity

**What it does.** Each wrapped request runs its DB work inside a single transaction that
carries the caller's `user_profiles.id` in a transaction-local GUC:

```
set_config('app.current_user_id', <user_profiles.id>, true)   -- true = transaction-local
```

Any query in that unit of work can read it back via
`current_setting('app.current_user_id', true)`. R2's policies will key off
`nullif(current_setting('app.current_user_id', true), '')::int` (the GUC reads back as `''`,
not NULL, once defined on a connection — hence the `nullif`).

**Why it's safe.** Purely additive. No role switch, no `DATABASE_URL` change, no policy on
any real table — so it cannot leak data or change what any user sees. It only stamps an
identity the DB currently ignores. Existing `auth()` + `WHERE owner_user_id` /
`assertCareAccess` checks all remain the actual gate.

### Mechanism (three small pieces)

1. **`utils/sql.js` — the `sql` proxy.** The exported `sql` is a `Proxy` over the porsager
   surface. When a request transaction is active (tracked in `AsyncLocalStorage`) every call
   — tagged templates, `sql.json`, `sql.unsafe`, `sql.begin`, … — delegates to *that*
   transaction; otherwise it falls back to the global pool. Untouched routes therefore behave
   exactly as before (pool fallback). `pool`, `getActiveTx`, `runWithTx` are also exported.
2. **`utils/requestContext.js` — `withRequestContext(handler)`.** Opens `sql.begin(tx => …)`,
   resolves identity (`auth()` → `resolveUserId`) and sets the GUC via `setCurrentUserId`,
   then runs the handler inside the ALS scope. If no real pool is available (unit tests mock
   the `sql` module; or `DATABASE_URL` is unset) it transparently passes through to the
   handler with no transaction — which is why the mocked unit suite stays byte-identical.
3. **GUC reset.** `set_config(..., true)` is transaction-local, so it auto-resets at
   COMMIT/ROLLBACK. The next request reusing the same pooled connection never sees the prior
   id (the anti-leak integration test proves this on the real engine).

### The seam — why a pilot, not a global middleware

A global seam technically exists: `__create/index.ts` / `__create/route-builder.ts` are
git-tracked and hand-maintained (not generated), and `route-builder` dispatches every API
route. We **deliberately did not** wrap there for R1. Doing so would force a per-request
transaction **and** identity resolution onto all ~98 routes at once — including unauthenticated
endpoints, the `/api/auth` handler, and the `/integrations` proxy — and would hold a pooled
connection for every request's full duration (a concern for any future streaming response).
That is the big-bang risk the RLS plan tells us to avoid.

Instead R1 applies `withRequestContext` to a **pilot** of representative routes and leaves
everything else untouched (the proxy's pool fallback keeps them identical):

- `GET/POST/PATCH /api/pets` — owner reads + writes.
- `GET/POST /api/providers` — provider routes resolving identity via `resolveUserId`.

### Rollout plan (follow-up: R1-rollout) — ✅ DONE

Applying the wrapper to a route is mechanical and per-file:

1. Drop `export` from each `GET/POST/PUT/DELETE/PATCH` declaration (bodies unchanged).
2. `import { withRequestContext } from "@/app/api/utils/requestContext";`
3. Re-export wrapped: `export { withRequestContext(GET) as GET, … }`.

**Completed** (R1-rollout ticket): all 57 remaining DB-touching `route.js` files were converted
this way, joining the 2 pilots (`pets`, `providers`) — **59 routes total** now set identity. 5
routes that issue no `sql` query are intentionally left unwrapped (auth bridges `auth/token` +
`auth/expo-web-success`, the Storage proxy `upload`, and the `__create/*` diagnostics); wrapping
a DB-less route would be pure overhead, and the auth bridges must run outside the identity txn.

A static completeness guard — `src/app/api/rls-rollout-completeness.test.js` — scans every
`route.js` and FAILS if any non-allowlisted file still exports a bare
`(GET|POST|PUT|PATCH|DELETE)` handler, so a future un-wrapped route can't silently regress the
rollout before R3. The allowlist there is also enforced to genuinely import no `sql`.

The duplicate identity resolution (wrapper + handler both call `auth()`/`resolveUserId`) is
acceptable at this scale; a later cleanup can fold identity-setting into `resolveUserId`
itself. Alternatively, once the mechanism is proven in production, the wrapper can be promoted
to a single `route-builder` middleware — but that decision belongs to its own ticket, not the
mechanical rollout.

### Tests (real PG, `npm run test:integration`)

`test/integration/rls-identity.integration.test.ts`:

- **readback** — the GUC is visible to every query in the same unit of work.
- **anti-leak** — after a unit ends, a pool query (and a separate unit) never sees the prior id.
- **proxy fidelity** — tagged templates, `sql.json`, `sql.unsafe` all work through the proxy,
  inside and outside a request context.
- **RLS-capability smoke** — a throwaway `FORCE ROW LEVEL SECURITY` table + non-owner role +
  a `current_setting`-keyed policy returns only the matching owner's rows (and zero with no
  identity). De-risks R2 on this PG18 harness (Supabase runs PG15).

## R2a — role, helpers, and `pets` policies (first real table)

R2 is delivered table-group by table-group. **R2a** lays the shared foundation — the
non-owner role + the reusable helper functions — and applies policies to the **`pets`
table only**. Remaining groups (health_*, vet records, social, routines, provider tables)
are later R2 tickets (R2b…), each harness-proven the same way.

> ⚠️ **These migrations (`0019`, `0020`) are HARNESS-ONLY.** The integration harness runs
> every migration against a throwaway embedded Postgres, so the role + helpers + `pets`
> policies exist *there* and are proven as `pawpi_app`. They are **NOT applied to
> Supabase** this ticket. **R3** applies the whole accumulated R2 migration set at the
> `DATABASE_URL` cutover to `pawpi_app`. Applying `FORCE RLS` in prod now — while the app
> still connects as the privileged owner and only the R1 *pilot* routes set identity —
> would make every non-identity route read **zero rows** (an outage). RLS is only safe in
> prod once (a) every route sets identity (R1-rollout) **and** (b) the app connects as the
> non-owner role (R3).

### The role — `pawpi_app` (`0019`)

`LOGIN`, **`NOBYPASSRLS`** (a `BYPASSRLS` role would silently defeat every policy), no
`SUPERUSER`/`CREATEDB`/`CREATEROLE`. Least-privilege grants: `USAGE` on schema,
`SELECT/INSERT/UPDATE/DELETE` on tables, `USAGE` on sequences (identity-column inserts) —
no `TRUNCATE`/`REFERENCES`/`TRIGGER`, no DDL. `ALTER DEFAULT PRIVILEGES` keeps future
tables covered. Role creation is guarded by a `DO $$ … $$` catalog check (`CREATE ROLE`
has no `IF NOT EXISTS`) so the migration is idempotent on a fresh DB.

### The helpers (`0019`)

- **`current_app_user_id()`** — `nullif(current_setting('app.current_user_id', true), '')::int`.
  Maps both "never set" and "reset" (`''`) to `NULL`, so any policy comparing against it is
  `NULL`/false when no identity is in scope → **deny by default**. Pure GUC read, plain
  `STABLE` (no `SECURITY DEFINER` needed).
- **`app_provider_has_grant(pet_id, scope DEFAULT NULL)`** — `EXISTS` over `provider_staff`
  (active, `user_profile_id = current_app_user_id()`) joined to `care_access_grants`
  (active, unexpired, optional scope). Mirrors `assertCareAccess`'s grant path.
- **`app_provider_has_booking(pet_id)`** — `EXISTS` over active `provider_staff` joined to
  a non-deleted `vet_appointments` row for the same provider. Mirrors the booking-inbox
  path (which surfaces a pet's *name* to any active staff member, no grant required).

**Why the provider helpers are `SECURITY DEFINER` (+ pinned `search_path`).** They read
`provider_staff` / `care_access_grants` / `vet_appointments`, which get their **own RLS in
later R2 tickets**. Running the membership/grant lookup as the table owner (DEFINER) keeps
it from being re-filtered by those tables' future policies — which would both *under-count*
(a real grant the policy can't see) and risk **infinite policy recursion** (pets policy →
helper → care_access_grants policy → …). `STABLE` lets the planner cache them per-statement.
`SET search_path = public, pg_temp` closes the classic DEFINER search-path-hijack hole.
`EXECUTE` is granted to `pawpi_app` explicitly so a future `REVOKE … FROM PUBLIC` is safe.

> Follow-up caveat for R2b+: when `provider_staff` / `care_access_grants` themselves get
> RLS, they must **not** be `FORCE`-d in a way that re-filters these owner-run helpers (or
> the helpers must run under a `BYPASSRLS` path). The harness will catch a regression here.

### The `pets` policies (`0020`)

`ENABLE` + `FORCE ROW LEVEL SECURITY`, then two permissive policies that mirror the routes
**exactly — no wider**:

- `pets_owner_all` `FOR ALL` — `USING`/`WITH CHECK owner_user_id = current_app_user_id()`.
  The owner reads and writes their own pets (`GET/POST/PATCH /api/pets`, `/api/pets/[id]`
  all scope `WHERE owner_user_id = me`; `WITH CHECK` pins inserts/updates to the caller).
- `pets_provider_read` `FOR SELECT` — `USING (app_provider_has_grant(id) OR
  app_provider_has_booking(id))`. A provider with an active grant (e.g. the notes route's
  `SELECT owner_user_id FROM pets` after its grant check) **or** a booking (the inbox's
  `JOIN pets … AS pet_name`) **reads** the pet. Providers never create/modify pets, so there
  is no provider write policy — a non-owner write simply matches no row / fails `WITH CHECK`.

### Known gap (tracked follow-up, NOT R2a)

`GET /api/pets/[id]/profile` (by id **or** handle) and the social feed's `JOIN pets` expose
a **limited column subset** of *any* pet to any signed-in user — broader than owner + grant
+ booking. RLS is row-level, not column-level, so at R3 those reads would return zero rows
under the `pets` policy above. Reconciling the social-read path (a scoped public-read
predicate, a column-restricted view, or a service-role read) is a tracked R2/R3 follow-up.
R2a is deliberately scoped to the access the pet-management routes enforce today.

### Tests (`test/integration/pets-rls.integration.test.ts`)

Connects a **second** porsager client **as `pawpi_app`** (the real RLS target;
`NOBYPASSRLS`), sets `app.current_user_id` per transaction, and proves on the **real `pets`
table**: owner-only visibility; zero rows with no identity; provider read via active grant
(and zero after revoke / expire / inactive-staff); provider read via booking (and zero when
soft-deleted / unrelated provider); owner write allowed, provider write/delete blocked,
cross-owner insert rejected by `WITH CHECK`. The harness's owner role is a **superuser**, so
`FORCE RLS` constrains only `pawpi_app` — the other integration suites (which connect as the
owner) are unaffected.

> Updated by **R2b** (below): the provider-read tests were removed and the read tests
> rewritten to the corrected any-authed rule. This file now proves pets **read = any authed,
> write = owner only**.

## R2b — social / public-read tables (`posts`, `post_paws`, `post_barks`, `pet_follows`, `pet_friendships`)

**The framework — social vs private.** PawPi is a social app. Two opposite access shapes run
through it, and R2 handles them as distinct table groups:

- **Social / public-read** (this ticket): any **logged-in** user may *read* the data — they
  view other pets' profiles and see other pets' posts in the global "Suggested" feed — but
  only the **actor** may *write* their own rows. Read predicate is simply
  `current_app_user_id() IS NOT NULL` ("any authenticated user"); `NULL` (no identity) → deny.
- **Private / medical** (R2c, later): strict **owner**, or a provider with an active
  scope-covering **grant**. The real leak-protection group.

Mirroring this is the whole point of R2 — the policies must match what the routes already do,
no wider. The route SQL was read directly (`/api/posts`, `/api/posts/[id]/paw`,
`/api/posts/[id]/barks`, `/api/pets/[id]/follow`, `/api/pets/[id]/profile`,
`/api/social-walks`) to pin each predicate.

### The `pets` read-rule CORRECTION (closing the R2a gap)

R2a flagged it explicitly: `GET /api/pets/[id]/profile` (by id **or** handle) and the feed's
`JOIN pets` expose any pet to **any signed-in user** — broader than owner + grant + booking.
Under R2a's `pets_provider_read` those reads would return **zero rows** at the R3 cutover (an
outage of the social surface). R2b fixes it: **drop** `pets_provider_read` (subsumed) and add

```
pets_authed_read  FOR SELECT  USING (current_app_user_id() IS NOT NULL)
```

`pets_owner_all` (the `FOR ALL` owner policy) is **untouched**, so writes stay owner-only;
permissive `SELECT` policies OR together, so the effective access becomes **read = any authed,
insert/update/delete = owner only**. The `app_provider_has_grant` / `app_provider_has_booking`
helpers **remain defined** — no pets policy uses them now; they gate the **medical** tables in
R2c.

### The per-table model (`0021_rls_social.sql`)

Each table gets `ENABLE` + `FORCE ROW LEVEL SECURITY`. DML + sequence grants are already
provided by `0019`'s blanket `GRANT … ON ALL TABLES` + `GRANT USAGE ON ALL SEQUENCES` (these
tables predate `0019`), exactly as `pets` (`0020`) relied on — no per-table re-grant; the
as-`pawpi_app` test is the proof the grants suffice.

| Table | Read | Write |
|---|---|---|
| `posts` | any authed (global feed + profile grids) | author — `user_id = current_app_user_id()` |
| `post_paws` | any authed (counts / `user_has_pawed`) | actor — `user_id = current_app_user_id()` (INSERT/DELETE) |
| `post_barks` | any authed (comments + counts) | author — `user_id = current_app_user_id()` (`pet_id` is nullable/legacy, **not** gated) |
| `pet_follows` | any authed (follower/following counts, `isFollowing`, feed subqueries) | owner of the **follower** pet — `EXISTS (pets WHERE id = follower_pet_id AND owner_user_id = me)` (INSERT/DELETE) |
| `pet_friendships` | **participant only** — `requester_user_id = me OR receiver_user_id = me` | same participant predicate (`WITH CHECK`) |

The author/actor tables use the same two-policy shape as `pets`: a broad `FOR SELECT`
any-authed read policy + a `FOR ALL` actor policy (`USING`/`WITH CHECK user_id = me`). Because
the read policy is `SELECT`-only, `INSERT`/`UPDATE`/`DELETE` are governed solely by the actor
policy → writes stay actor-scoped while reads are public-within-the-app.

`pet_follows` is the one table whose write predicate reaches another table: it `EXISTS`-checks
`pets` for ownership of the **follower** pet. That subquery runs under `pets`' RLS as
`pawpi_app`, but the follower pet is always the caller's **own** pet → visible via
`pets_owner_all`, so **no `SECURITY DEFINER` helper is needed** (unlike the provider helpers,
which must see *other* owners' grant rows).

`pet_friendships` is **not** public: the only app usage (`social-walks` GET, `friends_only`)
reads friendships where one of the caller's pets participates. There is **no friendship write
route** today, so the policy is a single participant-scoped `FOR ALL` (the safe default — once
`FORCE RLS` is on, the table must not be left un-policied). A non-participant reads and writes
zero.

### Tests (`test/integration/social-rls.integration.test.ts` + updated `pets-rls`)

`social-rls` connects as `pawpi_app` and proves, per table: any authed user reads any row;
the author/actor (and only them) writes/edits/deletes their own; a forged-`user_id` write is
rejected by `WITH CHECK`; no identity → zero. `pet_follows`: the follower pet's owner can
follow/unfollow, a non-owner of the follower pet cannot; `pet_friendships`: participant access
only, a non-participant sees/writes zero. The headline pets gap-closed proof (non-owner reads
any pet; writes stay owner-only) lives here; the exhaustive pets matrix lives in the updated
`pets-rls.integration.test.ts`.

> ⚠️ **`0021` is HARNESS-ONLY** — proven in the embedded-Postgres harness, **NOT applied to
> Supabase**. R3 applies the whole accumulated R2 set at the `DATABASE_URL` cutover to
> `pawpi_app`. (Same rule as R2a; see the warning under §R2a.)

## R2c — owner-only PRIVATE tables (health logs, vet-record extras, scheduling)

The other half of R2b's framework: the **PRIVATE** group. A pet's health and scheduling
data is read **and** written **only by the owner** — there is **no** any-authed read and
**no** provider access on **any** of these tables today. The predicate is **uniform** across
the whole group:

```
<table>_owner_all  FOR ALL  USING / WITH CHECK  owner_user_id = current_app_user_id()
```

`current_app_user_id()` (0019) returns the caller's `user_profiles.id`, `NULL` when unset →
the `int` comparison is `NULL`/false → **deny by default** (no identity reads/writes zero).
This mirrors the routes exactly: every read/write of these tables is scoped
`WHERE owner_user_id = me`, and no route exposes them to a provider or another user.

### The tables (`0022_rls_owner_private.sql`)

Nineteen tables, all with `owner_user_id integer NOT NULL → user_profiles(id)`:

- **Health logs (0008)** — `health_food_logs`, `health_general_checks`,
  `health_medical_care_logs`, `health_mobility_logs`, `health_pee_logs`,
  `health_photo_checks`, `health_poo_logs`, `health_vomit_logs`, `health_walk_logs`,
  `health_weight_logs`, `health_wellness_logs`, `health_timeline_events`.
- **Vet-record extras (0005)** — `pet_allergies`, `pet_conditions`, `pet_lab_results`,
  `pet_surgeries`, `vet_documents`. (These are **not** the provider-readable medical records;
  `pet_medical_profiles` / `vet_notes` / `pet_vaccinations` are R2d.)
- **Scheduling** — `routines` (0006), `reminder_dismissals` (0011).

Because the policy is identical for every table, the migration applies it in a
`DO $$ … FOREACH … EXECUTE format(...) … $$` loop over the table-name array — one source of
truth for the predicate, impossible for one table to drift from another. DML + sequence
grants come from 0019's blanket grants (these tables predate 0019); no per-table re-grant.

### Provider exclusion is the point

The provider record route reads **only** `pet_medical_profiles` / `vet_notes` /
`pet_vaccinations` (R2d) — **none** of the tables above. So a provider, **even with an active
care grant**, must get **zero rows** from these tables. The grant/booking helpers (0019) are
deliberately **not** referenced here; they gate the R2d medical-record tables. The integration
test proves this directly: a provider-staff user holding an active `medical_read` grant for
A's pet (the helper returns `true`) still reads zero rows from the health/routine/allergy
tables.

### Future-provider note (do NOT build it here)

The care-access scope set includes `health_logs_read` / `health_logs_write`, intended for a
**future** provider type — e.g. a walker writing walk logs, a groomer writing coat notes. But
**no route grants providers access to the `health_*` tables today**, so they are owner-only
**now**. When such a route ships, **that feature's ticket** updates the relevant policy (e.g.
adds an `app_provider_has_grant(pet_id, 'health_logs_read'/'…write')` branch). R2c does not
pre-build it.

### Tests (`test/integration/owner-private-rls.integration.test.ts`)

Connects as `pawpi_app` and proves, using three representative tables (a health log, a
routine, a vet-record extra): the owner reads/writes only their own rows; a non-owner sees
zero and cannot update/delete/insert-as-owner (`WITH CHECK`); no identity → zero; and the
headline **provider-with-grant exclusion** (active `medical_read` grant → still zero
read **and** zero write). A **catalog check** then loops over the full 19-table list and
asserts each has `relrowsecurity` + `relforcerowsecurity` true and a `<table>_owner_all`
policy present — so no table is left un-policied under `FORCE` (which would silently deny all
access) and the migration covered the whole list.

> ⚠️ **`0022` is HARNESS-ONLY** — proven in the embedded-Postgres harness, **NOT applied to
> Supabase**. R3 applies the whole accumulated R2 set at the `DATABASE_URL` cutover to
> `pawpi_app`. (Same rule as R2a; see the warning under §R2a.)

## R2d — provider-accessible records (`pet_medical_profiles`, `vet_notes`, `pet_vaccinations`, `vet_appointments`)

The third shape, distinct from R2b (public read) and R2c (owner-only): the group where a
provider's access is **real**. Because a provider may **read** more than they may **write**
(and on the bookings table not at all by grant), READ and WRITE scopes **differ per table**,
so the policies are **split per command** rather than the single uniform `FOR ALL` of R2c.

**The shape.** Every table keeps the owner's full access as one `FOR ALL` owner policy
(`USING`/`WITH CHECK owner_user_id = current_app_user_id()`). Permissive policies OR together
**per command**, so adding a provider `FOR SELECT` / `FOR INSERT` / `FOR UPDATE` policy widens
**only that command** for the provider and leaves the rest owner-only. This is the same
two-tier pattern as `pets` (R2a): one owner `FOR ALL` + narrow provider command policies.

**Mirrors the routes exactly — no wider.** The route SQL was read directly to pin each
predicate (`providers/[id]/pets/[petId]/record` → `medical_read` SELECTs profile + notes +
vaccinations; `.../notes` → `medical_write` INSERTs `vet_notes`; `.../vaccinations` →
`vaccinations_write` INSERTs `pet_vaccinations`; the bookings `inbox`/`[appointmentId]` →
active staff SELECT/UPDATE of `vet_appointments WHERE provider_id`; owner `book` + owner
`vet-appointments` routes → owner INSERT/UPDATE/(soft-)delete):

| Table | SELECT | INSERT | UPDATE / DELETE |
|---|---|---|---|
| `pet_medical_profiles` | owner OR `grant(medical_read)` | owner only | owner only |
| `vet_notes` | owner OR `grant(medical_read)` | owner OR `grant(medical_write)` | owner only |
| `pet_vaccinations` | owner OR `grant(medical_read)` | owner OR `grant(vaccinations_write)` | owner only |
| `vet_appointments` | owner OR `staff_of(provider_id)` | owner only | UPDATE: owner OR `staff_of(provider_id)`; DELETE: owner only |

The medical three reuse the existing `app_provider_has_grant(pet_id, scope)` helper (0019),
matching `assertCareAccess`'s per-scope check. No provider route writes `pet_medical_profiles`,
so it has no provider write policy. The owner `pet_vaccinations` write-through path (the
medical-care-logs reconciliation that inserts vaccinations in **owner** context) is the owner
`INSERT` branch and is unaffected.

### The new helper — `app_is_active_staff_of(provider_id)` (`0023`)

`vet_appointments` is the **hybrid**: a provider reaches a booking by **active staff
membership of the row's `provider_id`** — the booking inbox/actions authorize with
`requireProviderRole`/`ALL_PROVIDER_ROLES` (active staff, **any** role), **not** a care grant.
So the predicate is a new helper, the booking analogue of `app_provider_has_grant`:

```
app_is_active_staff_of(p_provider_id) → EXISTS provider_staff
  WHERE provider_id = p_provider_id AND user_profile_id = current_app_user_id()
    AND status = 'active'
```

`SECURITY DEFINER` + pinned `search_path = public, pg_temp` + `STABLE`, exactly like 0019's
provider helpers and for the same reason: it reads `provider_staff`, which gets its own RLS in
**R2e**, so running it as the table owner keeps it from being re-filtered by that future policy
(under-count) and avoids policy recursion (`vet_appointments` policy → helper →
`provider_staff` policy → …). `EXECUTE` is granted to `pawpi_app` explicitly.

The **grant-vs-membership distinction** is the point of the bookings split: a provider with an
active care **grant** but **no staff membership** of the booking's provider sees **zero**
appointments, and a staff member of a **different** provider sees only **their** provider's
bookings. Providers never INSERT an appointment (the owner books; the `provider_id` on the row
is the *target*) and never DELETE one (they cancel via a `booking_status` UPDATE) — so both are
owner-only, matching the routes.

DML + sequence grants come from 0019's blanket grants (all four tables predate 0019). The
helpers from 0019 are reused unchanged.

### Tests (`test/integration/provider-records-rls.integration.test.ts`)

Connects as `pawpi_app` and proves, per table: owner reads/writes only their own rows; a
provider with the relevant active grant reads (and, where the route allows, INSERTs onto the
owner's record) but cannot UPDATE/DELETE; a read-only grant is rejected at the INSERT
`WITH CHECK`; no grant / no identity → zero. For `vet_appointments`: active staff SELECT (inbox)
+ UPDATE (booking_status); staff of a different provider, a grant-but-not-staff provider, and a
different owner each see zero; the provider cannot INSERT (WITH CHECK) or DELETE. The grant
**lifecycle** (revoked / expired / inactive-staff each flip provider access to zero) mirrors
`assertCareAccess`. A catalog check asserts all four tables are `ENABLE` + `FORCE` RLS and carry
their expected per-command policies.

> ⚠️ **`0023` is HARNESS-ONLY** — proven in the embedded-Postgres harness, **NOT applied to
> Supabase**. R3 applies the whole accumulated R2 set at the `DATABASE_URL` cutover to
> `pawpi_app`. (Same rule as R2a; see the warning under §R2a.)

### Remaining R2 groups (follow-ups, after R2d)

- **R2e — provider/business tables** (below) — `providers`, `provider_staff`, services,
  locations, reviews. _(now done)_
- **R2f — consent tables** — `care_access_grants`, `care_access_audit`.
- **R1-rollout** — apply `withRequestContext` to all ~93 remaining routes (prerequisite for R3).
- **R3 cutover** — apply ALL R2 migrations to Supabase + switch `DATABASE_URL` to `pawpi_app`.

## R2e — provider / business entity tables (`providers`, `provider_staff`, `provider_services`, `provider_locations`, `provider_reviews`)

The fourth access shape, distinct from R2b (public read), R2c (owner-only) and R2d
(provider-accessible medical): access is by provider-**staff membership** (active staff /
`owner|admin` / the business owner), with a **published-discovery public-read** window. The
route SQL was read directly (`providers` GET/POST/PATCH + `publish`, `discover`,
`public/[slug]`, services/locations/staff/`staff/accept`, `provider-invites`) to pin each
predicate — no wider.

### The new helpers (`0024`)

Both `SECURITY DEFINER` + pinned `search_path = public, pg_temp` + `STABLE`, exactly like
`0019`/`0023`'s provider helpers and for the same reason: they read `provider_staff`, which
gets its **own RLS in this migration**, so running them as the owner (DEFINER) keeps them
from being re-filtered by `provider_staff`'s policy (under-count) and avoids policy recursion
(`provider_staff` policy → helper → `provider_staff` policy → … is exactly what Postgres
rejects with "infinite recursion detected in policy").

- **`app_is_provider_admin(p_provider_id)`** — `EXISTS` active `provider_staff` for the caller
  with `role IN ('owner','admin')`. Mirrors `requireProviderRole`'s **default** gate, used by
  every provider **write** route.
- **`app_provider_has_active_staff(p_provider_id)`** — `EXISTS` *any* active `provider_staff`
  for the provider. Used **only** by the `provider_staff` INSERT bootstrap (below).

(`app_is_active_staff_of` from `0023` covers the any-active-staff reads.)

### The per-table model (`0024`)

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `providers` | published **OR** owner **OR** `active_staff_of(id)` | `owner_user_profile_id = me` | `is_provider_admin(id)` | owner only |
| `provider_staff` | `active_staff_of(provider_id)` **OR** my own row | **bootstrap OR invite** (below) | my own row (accept) **OR** `is_provider_admin` | none (soft-remove is an UPDATE) |
| `provider_services` | `active_staff_of` **OR** active service of a published provider | `is_provider_admin` | `is_provider_admin` | `is_provider_admin` |
| `provider_locations` | `active_staff_of` **OR** any location of a published provider | `is_provider_admin` | `is_provider_admin` | `is_provider_admin` (hard delete) |
| `provider_reviews` | reviewer — `owner_user_id = me` | `owner_user_id = me` | `owner_user_id = me` | `owner_user_id = me` |

`provider_services` / `provider_locations` use the same **two-tier** shape as R2d (an admin
`FOR ALL` policy + a public-read `FOR SELECT`): permissive policies OR per command, so writes
stay `owner|admin` while the read widens to the public for a published provider's data. The
public-read `EXISTS (providers … status='published')` runs under `providers`' own SELECT RLS —
a published provider is visible there, so no DEFINER helper is needed.

`provider_reviews` is a single owner(reviewer)-scoped `FOR ALL` policy: **no route reads or
writes reviews today** (reviews-surfacing is deferred), so this keeps the table from being
un-policied under `FORCE` without granting any access the routes don't. **Future:** when
reviews-surfacing ships (public read of a provider's reviews), that feature's ticket adds a
`FOR SELECT` public-read policy here.

### The `providers` SELECT owner branch — required, not redundant

`providers_select` is `published OR owner_user_profile_id = me OR active_staff_of(id)`. The
`owner_user_profile_id` branch looks redundant (the owner is always also active staff) but is
**load-bearing for the create CTE**: the providers-create route inserts the provider **and** its
owner `provider_staff` row in **one** data-modifying CTE, and `INSERT … RETURNING` (plus the
trailing `SELECT * FROM new_provider`) applies the **SELECT** policy to the brand-new **draft**
row in that same statement. Data-modifying CTEs share one snapshot, so the just-inserted owner
staff row is **not visible** yet → `app_is_active_staff_of(id)` is still false. `owner_user_profile_id`
lives **on the providers row the INSERT just set**, so it is the only branch that lets the creator
read their own draft provider back. (Discovered by the harness: without it the create CTE fails
with "new row violates row-level security policy for table providers".)

### The `provider_staff` INSERT bootstrap — membership-**absence** gated

The owner row inserted by the create CTE cannot verify *"this provider is owned by me"* by
selecting the `providers` row: same snapshot (the sibling `providers` INSERT is invisible),
and `providers`' own SELECT RLS would hide a just-created draft anyway. So the gate is
membership **absence**, which **is** snapshot-safe:

```
(user_profile_id = me AND role = 'owner' AND NOT app_provider_has_active_staff(provider_id))  -- BOOTSTRAP
OR (app_is_provider_admin(provider_id) AND role IN ('admin','staff','vet'))                   -- INVITE
```

A brand-new provider has **no active staff** yet (the only invisible row is the one being
inserted) → bootstrap allowed. An established provider always has its **unremovable owner** as
active staff → a bare owner-insert against someone else's provider is **rejected**. This is why
`app_provider_has_active_staff` exists and is `SECURITY DEFINER` (it must read `provider_staff`
without recursion). The naive `EXISTS (providers WHERE owner = me)` bootstrap the access model
first sketched **cannot work** in the atomic CTE — proven in the harness.

### Recursion re-proof

The `SECURITY DEFINER` helpers (`0019`'s `app_provider_has_grant`/`app_provider_has_booking`,
`0023`'s `app_is_active_staff_of`, and `0024`'s two) all **read `provider_staff`**, which is now
`FORCE`-RLS'd. Being DEFINER (owned by the privileged migration role) they still **bypass** that
RLS — the membership/grant lookup is not re-filtered and there is no policy recursion. The proof
is twofold: (a) the **full R2a–R2d integration suite stays green** (those tests exercise the
helpers against pets/medical/appointments — a broken or recursing `provider_staff` RLS would turn
them red), and (b) **explicit assertions** in `provider-business-rls` that
`app_is_active_staff_of` / `app_is_provider_admin` / `app_provider_has_active_staff` return the
right booleans when called as `pawpi_app` with `provider_staff` under `FORCE` RLS.

### Tests (`test/integration/provider-business-rls.integration.test.ts`)

Connects as `pawpi_app` and proves, per table: discovery (published readable by any authed,
draft only by staff), management read (active staff), `owner|admin` writes (plain staff / outsider
→ zero or `WITH CHECK` reject), the **real bootstrap CTE** (creating a provider + its owner staff
row as `pawpi_app` succeeds) and that a bare owner-insert into an existing provider is rejected,
invitee self-accept, `/provider-invites` self-read, services/locations public-vs-staff read, and
the reviews owner-scoping (provider staff get zero). Plus the recursion re-proof assertions and a
catalog check (every R2e table `ENABLE` + `FORCE` RLS with its expected policies). Integration
**81 → 109**; unit gate **391** unchanged.

> ⚠️ **`0024` is HARNESS-ONLY** — proven in the embedded-Postgres harness, **NOT applied to
> Supabase**. R3 applies the whole accumulated R2 set at the `DATABASE_URL` cutover to
> `pawpi_app`. (Same rule as R2a; see the warning under §R2a.)

### Remaining R2 groups (follow-ups, after R2e)

- **R2f — consent ledger** (below, `0025`) — `care_access_grants` + `care_access_audit`. **Done.**
- **R1-rollout** — apply `withRequestContext` to all ~93 remaining routes (prerequisite for R3).
- **R3 cutover** — apply ALL R2 migrations to Supabase + switch `DATABASE_URL` to `pawpi_app`.

## R2f — consent ledger (`care_access_grants`, `care_access_audit`)

The **final** R2 policy group (`0025`). With it every real table is `FORCE`-RLS'd; only
**R1-rollout** + **R3 cutover** remain. These two tables are the cornerstone of
provider-design.md §2 (Consent) + §3 (`assertCareAccess` is the only path): the
per-(pet ↔ provider) **grant** the owner approves/revokes, and the **append-only audit log**
every provider access writes. No new helper — reuses `0023`'s `app_is_active_staff_of`.

### The per-command model (`0025`) — mirrors the routes exactly

`care_access_grants`:

- **SELECT** — `owner_user_id = current_app_user_id()` **OR** `app_is_active_staff_of(provider_id)`.
  The owner branch is the trust view (`GET /care-access/grants`, `WHERE owner_user_id = me`). The
  staff branch is **required, not a convenience** (see the snapshot note below).
- **INSERT** — `app_is_active_staff_of(provider_id) AND requested_by = 'provider'`. Mirrors
  `POST /providers/[id]/access-requests`: active staff request access; the owner **never** inserts a
  grant. Scope/booking validity is app-layer; the policy gate is staff membership.
- **UPDATE** — `owner_user_id = current_app_user_id()` (the owner's approve/deny/revoke via
  `PATCH /care-access/grants/[grantId]`). A provider **cannot** UPDATE — no self-approval. `WITH
  CHECK` defaults to `USING`; the transitions never change `owner_user_id`, so the owner predicate
  holds for the updated row and the route's `RETURNING *` reads back fine.
- **DELETE** — **no policy**. Grants are status-flipped (`pending→active→revoked/expired`), never
  deleted, and no delete route exists → `FORCE` denies it for everyone.

`care_access_audit` (append-only):

- **INSERT** — `staff_user_id = current_app_user_id()`. `assertCareAccess` (utils/careAccess.js)
  runs as the acting staff and writes one row per successful access; `WITH CHECK` pins
  `staff_user_id` so one staff member cannot forge a row attributed to another. **No `RETURNING`** in
  the helper, so no SELECT policy is needed for the app path.
- **SELECT / UPDATE / DELETE** — **none.** No audit-review reader exists yet, and an audit row is
  immutable, so leaving all three un-policied means `FORCE` returns/affects **zero rows** for
  everyone — the correct posture for an append-only log. **Future:** when an audit-review feature
  ships (owner sees who accessed their pet's data), *that* ticket adds a `FOR SELECT` policy — owner
  via the `grant_id → care_access_grants.owner_user_id` join (and/or the acting staff reading their
  own rows).

### The grants SELECT staff branch — required by the `RETURNING` snapshot (and `assertCareAccess`)

The R2f orientation floated "SELECT owner-only", but the **route shapes forbid it** — two app paths
need active staff to read grant rows:

1. **`access-requests` INSERT … `RETURNING *`** — `RETURNING` applies the SELECT policy to the
   just-created row in the **same snapshot** (the R2e lesson). The new row's `owner_user_id` is the
   **pet owner**, not the requesting staff member, so an owner-only SELECT policy would hide it and
   `RETURNING` would come back empty. `app_is_active_staff_of(provider_id)` is the only branch that
   lets the inserting staff read it back.
2. **`assertCareAccess` step 2** — does a **direct** `SELECT * FROM care_access_grants WHERE
   provider_id = … AND status='active' …` as the acting staff (**not** via the DEFINER helper), so it
   needs the same SELECT branch.

The branch grants no read the care relationship doesn't already imply (a provider reading the grants
for *their own* provider; `assertCareAccess` already lets active staff act on active ones). A
different provider's staff fails `app_is_active_staff_of(provider_id)` → zero.

### Recursion re-proof

`0019`'s `app_provider_has_grant` (`SECURITY DEFINER`, `STABLE`, pinned `search_path`) **reads
`care_access_grants`**, which R2f `FORCE`-RLS's. Being DEFINER (owned by the privileged migration
role) it still **bypasses** that RLS — the grant lookup is not re-filtered by the grants SELECT
policy (no under-count) and there is no policy recursion (the grants policies never call the helper,
so even an indirect loop can't form). The proof is twofold: (a) the **full R2a–R2e integration suite
stays green** (R2d's medical tables + R2a's pets/booking exercise `app_provider_has_grant` against
`care_access_grants` — a broken or recursing grants RLS would turn them red), and (b) an **explicit
assertion** in `care-access-rls` that `app_provider_has_grant` returns the right boolean (true with an
active grant; false after revoke / wrong scope / other provider / no identity) under `FORCE` RLS.

### Tests (`test/integration/care-access-rls.integration.test.ts`)

Connects as `pawpi_app` and proves, per table: grants SELECT (owner trust view + active staff;
different-provider staff / non-participant owner / no identity → zero); grants INSERT (active staff
with `RETURNING *` — the snapshot proof; owner / outsider / wrong-provider staff / forged
`requested_by` → reject); grants UPDATE (owner approve→active / revoke→revoked with `RETURNING`;
provider and non-participant owner → zero rows; DELETE denied for all); a live **revoke→zero**
cross-check through a medical table (revoke is instant); audit append-only (staff INSERTs own row,
cannot forge another's, SELECT zero for everyone, UPDATE/DELETE denied). Plus the recursion re-proof
assertion and a catalog check (both tables `ENABLE` + `FORCE` RLS with **exactly** the expected
policies — asserting the deliberate absence of any audit SELECT/UPDATE/DELETE policy). Integration
**109 → 130**; unit gate **391** unchanged.

> ⚠️ **`0025` is HARNESS-ONLY** — proven in the embedded-Postgres harness, **NOT applied to
> Supabase**. R3 applies the whole accumulated R2 set at the `DATABASE_URL` cutover to `pawpi_app`.
> (Same rule as R2a; see the warning under §R2a.)

## R2g — the cutover GAP CLOSURE (`0026`)

A mid-flight finding, not a planned group. The **R3 cutover began** — migrations `0019`–`0025`
were applied to **live Supabase** — and a verification check there (count policies per
RLS-enabled table) surfaced a **gap**: **7 public tables had RLS *enabled* but *zero* policies**.
Under `FORCE`/`ENABLE` with no policy, the not-yet-active `pawpi_app` role reads **zero rows** from
them — so at the `DATABASE_URL` flip those tables would be a silent outage. The 7 split into two
kinds, closed two ways by `0026`.

### Why the harness never caught it — the RLS-state nuance

The 7 tables had RLS enabled **by Supabase's own setup**, not by our migrations. The
embedded-Postgres harness applies only **our** migrations, which never enabled RLS on them — so in
the harness those tables have RLS **OFF**. The harness therefore **cannot reproduce** the
"RLS-on-no-policy" Supabase state for the auth/identity tables (the `0026` `DISABLE`s are no-ops
there). What the harness **can and now does** prove: the new `social_walks` policies, that
`pawpi_app` can read the identity tables, and — via the new completeness guard — that no harness
table is ever RLS-enabled-without-a-policy again.

### 1. Auth/identity infra — RLS-**EXEMPT** (5 tables): `DISABLE`, not policies

`auth_users`, `auth_accounts`, `auth_sessions`, `auth_verification_token`, `user_profiles` sit
**outside the RLS model by necessity**: the app reads them **before** `app.current_user_id` exists.
`resolveUserId` (`utils/currentUser.js`) — and every route's inline
`SELECT id FROM user_profiles WHERE auth_user_id = …` — reads `user_profiles` to **translate** the
auth id into the `user_profiles.id` that `withRequestContext` (R1) then stamps into the GUC. The
Auth.js adapter (`src/auth.js`) reads the `auth_*` tables during login/session, also pre-identity. A
policy keyed on `current_app_user_id()` would **deny the very lookups that establish the identity** —
an unbreakable chicken-and-egg lockout once `pawpi_app` connects. So `0026` `DISABLE`s RLS on all
five; they are protected by the auth flow + `0019`'s least-privilege grants, not by row policies.
(On Supabase the `DISABLE` flips RLS off so `pawpi_app` can bootstrap; in the harness it is a no-op.)

### 2. Social-walk DATA (2 tables): `ENABLE` + `FORCE` + policies mirroring the routes

The route SQL (`src/app/api/social-walks/**`) was read directly to pin each predicate — no wider:

- **`social_walks`** — a social/discovery surface. **Read = any authed**
  (`current_app_user_id() IS NOT NULL`): the GET route returns `nearby_pets` / `friends_only` walks
  owned by **other** users, and the join-request POST reads **any scheduled walk by id** (no
  visibility filter) so a prospective participant can see the walk it is joining. The route layer
  does the visibility/friendship filtering in its `WHERE`s; RLS only needs to not block those reads
  (same shape as `posts`, R2b). **Write = owner only** — a single `social_walks_owner_all` `FOR ALL`
  (`USING`/`WITH CHECK owner_user_id = current_app_user_id()`) + the any-authed `FOR SELECT`. There
  is no update/delete route today; the owner `FOR ALL` is the safe default for a `FORCE`-RLS'd table
  (must not be left un-policied) and keeps every write owner-scoped.
- **`social_walk_join_requests`** — per-command:
  - **SELECT** — `requester_user_id = me` (own requests, any status) **OR**
    `current_app_user_id() IS NOT NULL AND status = 'approved'` **OR** the walk owner
    (`EXISTS social_walks WHERE id = social_walk_id AND owner_user_id = me`). The **approved** branch
    is **required, not a convenience**: the discovery GET surfaces `approved_participants_count` via a
    `COUNT` subquery to any authed reader, and the join-request POST lets a **non-owner** prospective
    participant `COUNT` approved rows to enforce `max_pets`. A `COUNT` only sees RLS-visible rows, so
    approved rows must be readable to any authed user or those guards would silently undercount — the
    row-level equivalent of the count the app already exposes. A **pending** request stays private to
    its requester + the walk owner.
  - **INSERT** — the requester writes their own row (`WITH CHECK requester_user_id = me`); pet
    ownership + walk availability are the route's app-layer checks.
  - **UPDATE** — the walk owner only (approve/decline flips `status`). `social_walk_id` never
    changes, so the owner `EXISTS` holds for the updated row (`WITH CHECK` defaults to `USING`) and
    the route's `RETURNING *` reads it back (owner branch + the approved branch).
  - **DELETE** — no policy: no delete route → `FORCE` denies it for everyone.

  The owner `EXISTS` runs under `social_walks`' own (any-authed) SELECT RLS — the owner's walk is
  visible there — so **no `SECURITY DEFINER` helper is needed** and there is **no recursion**
  (`social_walks`' policies never reference `social_walk_join_requests`). Same self-referential-write
  reasoning as `pet_follows` (R2b).

### 3. The completeness guard (so this class of gap can't recur)

`test/integration/rls-gap-closure.integration.test.ts` adds a catalog meta-test (the analog of the
R1-rollout route-wrap guard `src/app/api/rls-rollout-completeness.test.js`): it enumerates **every
base table in schema `public`** and asserts each is either **(a)** `ENABLE` + `FORCE` RLS with
**≥1 policy**, or **(b)** in a documented `RLS_EXEMPT` allowlist (the 5 auth/identity tables). It
**FAILs naming** any table that is RLS-enabled-without-a-policy, forced-without-a-policy, or covered
by neither bucket — so a **new** table cannot silently regress the model and the R3 gap cannot recur
in the harness. (It cannot reproduce Supabase's enabled-on-auth state, but it locks the harness
invariant and forces any new table to be classified.)

> ⚠️ **`0026` is HARNESS-ONLY** — proven in the embedded-Postgres harness, **NOT applied to
> Supabase**. The user applies `0026` on Supabase **during the cutover**, then re-runs the
> policy-count check (gap → zero), then flips `DATABASE_URL` to `pawpi_app`. (Same rule as R2a.)

### R2 policy work is COMPLETE — R1-rollout DONE — only the R3 cutover remains

- **R1-rollout** — ✅ DONE. `withRequestContext` (R1) is now applied to every DB-touching route
  (59 total: 2 pilots + 57 rolled out), so EVERY request sets `app.current_user_id`. 5 `sql`-free
  routes are intentionally unwrapped (documented allowlist). A static completeness meta-test
  (`src/app/api/rls-rollout-completeness.test.js`) keeps it from regressing. See §"Rollout plan".
- **R2g gap closure** — ✅ DONE (`0026`, harness-only). The 7 RLS-on-no-policy tables found on live
  Supabase are now classified: 5 auth/identity tables `DISABLE`d (RLS-exempt), 2 social-walk tables
  policied. A completeness guard locks the invariant.
- **R3 cutover** (the only step that touches prod) — apply ALL R2 migrations (`0019`–`0026`) to
  Supabase in order, create the `pawpi_app` role there, **re-run the policy-count check (the R2g gap
  → zero)**, switch `DATABASE_URL` to `pawpi_app`, then a full cross-boundary sweep AS `pawpi_app`
  (owner isolation + provider consent + revoke-instant) on live Supabase. This is where RLS actually
  turns on in production.

## Data-API attack surface & key hygiene (AUDIT_2026-09 A-01 / A-32)

The RLS work above protects rows *once the app connects as `pawpi_app`*. Two things sit **beside**
it — the Supabase Data API (PostgREST) and the project keys — and they are the P0-latent surface the
September 2026 audit found. Prevention rules, so this class can't recur:

- **The app never uses the Supabase Data API.** Everything reaches Postgres through the app's own
  API as `pawpi_app` (porsager `postgres()` over `DATABASE_URL`); the mobile app talks only to
  `EXPO_PUBLIC_BASE_URL`. There is no `@supabase/supabase-js`, no `createClient`, no anon/publishable
  key, and no Realtime anywhere in the repo (evidence: `docs/db-data-api-safety-evidence.md`). So the
  publishable (anon) key **can stay unused**, and the Data API can be closed entirely.
- **Close the auto-API surface:** in the Supabase Dashboard → **Settings → API → Exposed schemas**,
  remove `public`. Nothing is lost (the app doesn't use it) and the PostgREST surface goes to zero
  even if a future migration re-grants something by mistake. This is the belt to `0126`'s braces.
- **`0126` (hand-applied) revokes the Supabase-default `GRANT ALL … TO anon, authenticated`** on every
  public table/sequence/function and revokes `EXECUTE … FROM PUBLIC` on routines, then re-grants only
  `pawpi_app` (+ `service_role` for seeds). `ALTER DEFAULT PRIVILEGES` (in `0126`, on top of `0019`'s
  grant-to-`pawpi_app`) makes the locked-down state the **default for future objects**, not a
  per-table thing to remember. `verify_0126.sql` proves anon/authenticated hold zero grants afterward.
- **Never embed the service-role / secret key client-side.** It is server-only (used by
  `/api/upload` and the seed scripts as `SUPABASE_SERVICE_ROLE_KEY`, and by `DATABASE_URL`), and it
  bypasses RLS — shipping it in the mobile bundle or web client would be a full-database credential.
  It is not in the repo or the bundle today; keep it that way.
- **If the publishable (anon) key was ever exposed, rotate it** (Dashboard → Settings → API). With
  the Data API closed and `0126` applied it grants nothing, but rotation is cheap insurance and the
  app never reads it, so nothing breaks.
- **CI locks the invariants:** `rls-gap-closure.integration.test.ts` (every public table RLS+policied
  or documented-exempt) and `security-hardening.integration.test.ts` (`SECURITY DEFINER` search_path
  pinned; `pawpi_app` is `NOBYPASSRLS`). The anon-grant half of A-01 can't be reproduced in the
  harness (no anon role / no PostgREST there) → it is guarded by `0126` + `verify_0126.sql` on
  Supabase and by the evidence doc.

## Private accounts (0192) — the social group gets a viewer rule

An owner's account is public (default) or private (`user_profiles.is_private`, Settings → Privacy & data). The R2b social
tables stop being "any signed-in user" for a private owner's pets:

- `posts`, `post_paws`, `post_barks` and `pet_follows` reads go through `app_can_view_pet(pet_id)` (SECURITY DEFINER):
  true for a public owner; for a private one only for the owner, anyone with an active grant on the dog, anyone who
  manages a pet that follows it (an accepted request) and admins. Writes are unchanged.
- Following a private owner's dog goes through `pet_follow_requests` (RLS: either side reads, the requester side creates
  and cancels, the target side declines) and `app_accept_follow_request(id)`. A trigger refuses a direct `pet_follows`
  insert onto a private owner's dog from any role that is subject to RLS.
- The `pets` row stays readable to any signed-in user (comments, notifications and search join it for name and photo);
  the API withholds species, breed, age, gender and dates for a dog the caller may not see (`utils/petPrivacy.js`).
- Health data is untouched and stays owner / grant scoped in both modes. `private-accounts.integration.test.ts` proves
  an accepted follower and a stranger read zero rows from the health tables, and fails if any health table ever gets an
  any-signed-in or follower-based read rule.
