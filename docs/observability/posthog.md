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

# Phase 1: PostHog SDK in the app

`anything/apps/mobile/src/telemetry/posthogBridge.js` starts `posthog-react-native` (+ `@posthog/react-native-plugin`
for native replay and crashes) only when ALL hold: native iOS/Android build, the "Help improve PawPi (anonymous)" switch
is ON, and `/api/telemetry/config` returns a `posthog` block, i.e. the server has `POSTHOG_APP_ENABLED=true` (plus the
token). Opt-out stops it at once.

What it sends: error tracking (JS + native crashes, stack traces; error boundaries report via `trackRenderError`),
masked session replay (all text/images masked, no console, no network), feature flags (`getFeatureFlag(key)`).
Anonymous (`personProfiles: 'never'`, no identify, GeoIP off). The app's own events still go only through the server.

Setup:
1. PostHog -> Project settings -> **Session replay**: turn on recordings; turn on "Always mask all text" and
   "Always mask all images in mobile apps"; optionally set a sampling rate. **Error tracking**: on.
   **General / IP data**: turn on "Discard client IP data".
2. Update the App Store and Play privacy labels (`docs/app-store-privacy-data-map.md`, PostHog SDK section).
3. Railway web service: `POSTHOG_APP_ENABLED=true`. A build without the SDK ignores the extra config.
Needs a native build (EAS); Expo Go and web never load the SDK.
