# PostHog (Phase 0: server-side forwarding)

Plan and product map: the "PostHog for PawPi" doc in the project. Phase 0 adds **no SDK to the app** and changes nothing the
phone sends.

## What is forwarded

| Source | PostHog event | Fields |
|---|---|---|
| `/api/telemetry/events` (accepted, allowlisted events only) | the event name as-is (`screen_view`, `funnel_step`, `tap`, …) | `distinct_id` = random `install_id`; `session_id`, `app_version`, `build`, `platform`, `os_major`, `locale`, the validated props; `source=app_telemetry` |
| Server Claude calls via `anthropicFetch()` (`src/lib/telemetry/anthropicFetch.js`) | `$ai_generation` | `feature`, `$ai_model`, tokens (incl. cache), `$ai_latency`, `$ai_http_status`, `$ai_is_error`, `$ai_stop_reason`. **No prompt, transcript or answer.** `distinct_id` = `pawpi-server` |

Every event: `$process_person_profile=false` (anonymous, cheaper), `$geoip_disable=true`, `$lib=pawpi-server`.
Timestamps: receive time minus each event's offset `t` within the batch, so funnel order holds.

`feature` keys: `smart_entry_parse`, `smart_entry_history_edit`, `visit_summaries`, `pet_records_enrichment`,
`business_draft_enrichment`, `business_site_assistant`. New Claude call sites: use `anthropicFetch("<feature>", url, init)`
instead of `fetch`.

## Setup (Railway, web service)

1. PostHog (EU Cloud) -> Project settings -> **Project API key** (`phc_…`).
2. Railway -> web service -> Variables: `POSTHOG_PROJECT_TOKEN=<that key>`. Redeploy.
3. Check: PostHog -> Activity shows `screen_view` / `funnel_step` within a minute of using the app; LLM analytics shows
   `$ai_generation` after a voice note.

Kill switches: `POSTHOG_FORWARD_ENABLED=false` (PostHog only), `TELEMETRY_INGEST_ENABLED=false` (all client telemetry).
Never retries, bounded queue (5,000 events, oldest dropped), 5 s timeout, off the request path; same contract as `loki.js`.

## Suggested first insights

- Funnels from `funnel_step` filtered by `funnel` = `activation`, `services`, `voice`, `health_logging`, `routines`
  (steps are in `registry.js` `FUNNELS`).
- Retention on `session_start`, broken down by `platform` and `locale`.
- LLM analytics: cost and p95 latency by `feature`; error rate by `$ai_http_status`.
