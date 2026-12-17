# Anonymized insights foundation (migration 0182)

**Goal.** Everything owners log (health, walks, food, weight, including voice Smart Entry) and what people search for becomes
PawPi's core dataset: it powers better in-app features and gives us aggregate patterns to talk to businesses and insurers
("dogs like yours", "demand for Saturday vet slots in Palermo is unmet"). The loop: more data → more businesses → more
options → more owners → more data.

**Rule that keeps it safe.** Individual rows never leave their owner-scoped tables. Only aggregate, k-anonymous cells
are ever built, and only those may be shown outside PawPi. PawPi does not sell data (owner, 2026-12-09).

## What 0182 adds

| Object | What it holds | Who can read |
|---|---|---|
| `insights_consents` | Append-only ledger of each owner's choice. **On by default** (no row = contributing); latest row wins. | The owner (own rows), admins |
| `demand_signals` | One row per search: service category, coarse area label, wanted weekday / part of day / lead days, filter keys, result bucket (`0`, `1-2`, `3-9`, `10+`), platform, day. **No user id, no free text, no coordinates.** Written only by `app_record_demand_signal`, which drops anything that looks like an address. Raw rows pruned after 25 months. | Admins |
| `insights_aggregates` | Monthly cells: `dataset` (`pet_health` / `demand`), `dims` (jsonb), `metric`, `value`, sample sizes. A CHECK refuses any cell below **10 distinct owners** (health) or **10 searches** (demand). | Admins |
| `app_refresh_insights(month)` | Rebuilds one month from the source tables, leaving out opted-out owners, demo and banned accounts. Idempotent. | Executed by the app role (cron) |

### Health cells

Cohort = pets of contributing owners with at least one log that month. Dimensions (grouping sets): species; species ×
age band; species × size band; species × breed; species × breed × age band. Metrics: `active_pets`, `share_vomit`,
`share_diarrhea`, `share_stool_blood`, `share_urinary_signs`, `share_increased_thirst`, `share_mobility_signs`,
`share_walk_logged`, `walk_minutes_per_week`, `median_weight_kg` (only with ≥ 10 weights). Free-text notes, photos, names,
exact dates and vet details are never read.

### Demand cells

Dimensions: category; category × area; category × wanted weekday; category × part of day; category × area × weekday.
Metrics: `searches`, `share_zero_results`, `share_two_or_fewer_results`, `avg_lead_days`. These show unmet demand
("vet, Saturday, Palermo: 40 % of searches found nothing").

**For the search thread:** call `select app_record_demand_signal(category, area, wanted_date, wanted_part, filters, result_count, platform)`
after each discovery search. `category` = `^[a-z][a-z_]{1,39}$` (e.g. `vet`, `groomer`, `walker`), `area` = a
neighbourhood/city label (never an address or coordinates), `wanted_part` ∈ morning/afternoon/evening/any,
`filters` = short keys (`open_now`, `has_slots`), `platform` ∈ ios/android/web. Never pass the search text.

## Consent and law

- **Owner decision (2026-12-09):** contribution is **on by default**, owners can turn it off in Settings at any time. Opting
  out removes them from every later rebuild, past months included.
- **GDPR (controller is in Spain):** legal basis is legitimate interest (art. 6(1)(f)) in improving the service with
  anonymous statistics, compatible with the original purpose (art. 6(4)); the opt-out is the art. 21 right to object.
  Aggregates with k ≥ 10 and no identifiers are anonymous data (recital 26). The privacy policy must say this clearly.
- **Argentina, Ley 25.326:** data is used in dissociated form (art. 28 allows statistical use when the holder cannot be
  identified); the policy discloses the use and the opt-out; rights of access/rectification/deletion unchanged.
- **App Store 5.1.1(ii):** usage data needs consent "even if anonymous" plus an easy way to withdraw. The Settings switch
  and policy text cover the withdrawal; the App Privacy label is updated with the code PR. **5.1.1(iv):** a feature must not
  be withheld to force consent to unnecessary data use.
- **Voice is NOT tied to the switch (owner decision 2026-12-10, reversing 2026-12-09).** Voice works for everyone; an
  opt-out only leaves the owner's logs out of the aggregates. This also removes the App Review 5.1.1(iv) risk. No audio
  or transcript is kept for anyone, so there is nothing about voice to leave out; the only voice number PawPi keeps is an
  anonymous daily take counter per provider (`voice_usage_daily`, 0190, no user id) for the provider bill, shown in the
  admin console Overview. `INSIGHTS_VOICE_REQUIRES_SHARING` is gone. Never make voice a PAID feature only for people who
  opt out: 5.1.1(ii) says paid functionality must not depend on sharing data.
- **Counsel review still pending** for the policy wording (same as the rest of the policy).

## Code (PR after 0182)

1. `GET/PUT /api/me/insights-consent` + a Settings switch "Help build anonymous pet insights" (EN + ES).
2. Privacy policy section (EN + ES, web + docs mirror) and `PRIVACY_VERSION` bump; App Privacy data map update.
3. Cron route `POST /api/insights/refresh` (current + previous month) on Railway.
4. Demand signal calls from discovery search (search thread).
5. Admin view of aggregates (later), and later still a reviewed export for partners.

## Behaviour patterns (migration 0194)

**Goal (Tats, 2026-12-10).** Understand behaviour and patterns from voice + AI use: what owners log with Quick add (voice or
typed, parsed by Claude), what they keep, which reminders they set up, what they look for ("vet near me", "walker Monday") and
whether they book. Shown in the admin console Overview ("Behaviour & patterns").

**Shape.** `behaviour_daily` holds anonymous counters only: one row per UTC day × surface × action × category × input
(voice / text / tap) × outcome × part of day (night / morning / afternoon / evening, from the person's local hour) × platform.
**No user id, no pet, no text, no transcript, no audio, no device, no place.** Written only by `app_record_behaviour`, which
refuses any value outside a fixed vocabulary and counts ONLY a signed-in owner who contributes to anonymous insights (same
switch as above; no row = contributing), never a demo or testing account. Opted-out owners keep every feature, voice
included; they are simply not counted. Counters older than 25 months are pruned. Admins read them through
`app_admin_behaviour(days)`.

| surface | actions | category |
|---|---|---|
| `quick_add` | `proposed`, `saved`, `nothing`, `failed` | item kind: `food`, `walk`, `poo`, `pee`, `vomit`, `wellness`, `weight`, `medication`, `vaccination`, `reminder`, … |
| `history_edit` | `edited`, `failed` | `none` |
| `search` | `searched` (outcome = result bucket `r0`, `r1_2`, `r3_9`, `r10_plus`) | service category (`vet`, `walker`, …) or `all` |
| `booking` | `booked`, `refused` | service capability |
| `reminder` | `created` | reminder kind |

Verify: `supabase/verify_0194.sql` (8 rows, all PASS). Applied through the approval-gated DB migration workflow; the app code
that writes and reads the counters ships in the PR after it and skips silently until it is applied.

### Which system is for what (one source, three views)

| System | What it is for | Reads |
|---|---|---|
| **Database (`behaviour_daily`, 0194)** | The record: daily anonymous counts, kept 25 months. Source of truth. | written only by `app_record_behaviour` |
| **Admin console → Overview, "Behaviour & patterns"** | Product questions: what do people log, keep, search, book; when; voice or typed. | `app_admin_behaviour(days)` (the table) |
| **Grafana → "PawPi — Voice, AI & behaviour patterns"** | Live operations: trends per hour, failures, AI/voice cost vs the credit, alerts. | `pawpi_behaviour_events_total` (added only after the database counted the same event), `pawpi_voice_*` (after the 0190 meter counted), `pawpi_ai_calls_total` |
| **Insights aggregates (0182)** | Monthly k-anonymous cells about pet health and demand, for partners later. | the owner-scoped logs + `demand_signals` |

So the console and Grafana count the same events with the same opt-out. Grafana counters restart with each deploy (Prometheus
`increase()` handles that) and keep the metrics retention, the database keeps 25 months: for long comparisons use the console.

## The General Check's eight areas (0218)

Tats (2026-12-17): *"when do small dog owners start to see that the teeth of the dogs are falling out … all of these
are just random examples but it's information. That's what we want to gather."*

PawPi already recorded that. The General Check marks eight areas — eyes, ears, teeth, skin, paws, face, mood, energy —
as **usual** or **changed**, and attaches findings from a fixed list of nine: redness, swelling, discharge, bad smell,
limping, excessive licking, hair loss, wound, other. `app_refresh_insights` read vomit, poo, pee, mobility, walks, food
and weight and stopped there, so none of it reached the aggregates and a question about teeth by breed and age had no
cell to answer it. 0218 adds two passes to the same function, writing into the same `insights_aggregates` table:

| metric | dims | what it is |
|---|---|---|
| `share_area_changed` | `{ species, breed?, age_band?, size_band?, area }` | Of the pets whose owner **looked at** that area this month, the share marked changed. |
| `pets_with_finding` | `{ species, finding }` | How many pets had that finding at all this month. |

Three decisions worth keeping:

1. **The denominator is "looked at", not "exists".** A pet whose owner never opened that area is in neither half, so an
   area nobody checks never reads as healthy. It also means a share is only as good as the checking habit behind it.
2. **Findings stay coarse, at species level.** Crossed with breed *and* age the cells would cut so thin that the floor
   of 10 owners would drop nearly all of them, and a cell that squeaks over the floor invites over-reading.
3. **Only codes, from both lists, on both passes.** An area key or a finding PawPi does not define is dropped rather
   than counted — on *both* metrics. An earlier draft filtered the areas on the share pass but not on the findings
   pass, so a made-up area's findings were still counted; the integration test caught it. The table's flat per-area
   text columns hold the owner's own wording in either language (`ok`, `usual`, `alta`, `juguetón` in today's rows) and
   are never read; `verify_0218.sql` row 4 fails the build if the function ever names one.

Nothing new is collected and no consent changes: same `insights_consents` ledger (no row = contributing), same
exclusion of demo and banned accounts, same floor of 10 distinct owners, which
`insights_aggregates_k_check` enforces in the database rather than trusting the SQL. The published policy's section 5
now lists the areas among its examples.
