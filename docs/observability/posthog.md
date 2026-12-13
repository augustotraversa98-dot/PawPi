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

**iOS: keep the Xcode 26.6 `image` pin in `eas.json`.** posthog-ios 4.x puts session replay and crash capture behind
Swift package traits, which Xcode projects support from Xcode 26.4. With the traits off the plugin does not compile
(`PostHogConfig has no member 'sessionReplay'`), which is how EAS build 48 failed; the EAS default for SDK 54 is Xcode
26.0. Xcode 26.6 compiles it (checked locally, Debug and Release).

## Readable crash stack traces (source map upload)

Release builds ship minified Hermes bytecode, so a crash stack trace in PostHog shows bundle offsets until the build
uploads its source maps. The upload is wired in but **off until the credentials exist**:

- `app.config.js` adds the `posthog-react-native/expo` config plugin (JS source maps; `skipOnConflict`, no
  MainActivity patch) only when `HOG_PERSONAL_API_KEY` and `HOG_PROJECT_ID` are both set. The upload step fails the
  native build when it cannot authenticate, so without both the plugin stays out and the build is unchanged.
- `metro.config.js` uses `getPostHogExpoConfig` (Expo's default config + a debug ID in each bundle) under the same
  condition.
- `hog` (PostHog's CLI) is a pinned devDependency, so EAS finds it in `node_modules/.bin`.

Turn it on (once):

1. PostHog → avatar → **Personal API keys** → **Create**. Scope: **Error tracking: Write** only. Project: PawPi only.
2. expo.dev → PawPi → **Environment variables** → add, for *production* and *preview*:
   - `HOG_PERSONAL_API_KEY` = the key, visibility **Secret**;
   - `HOG_PROJECT_ID` = `395750`;
   - `HOG_HOST` = `https://eu.posthog.com`.
3. Build as usual. PostHog → Error tracking → Settings → **Symbol sets** lists one per build.

Turn it off: delete `HOG_PERSONAL_API_KEY` from EAS. Never commit the key (`.env` is gitignored; CI runs gitleaks).
OTA updates (`eas update`) do not upload maps automatically: run `npx hog error-tracking upload dist --kind hermes`
after `npx expo export --dump-sourcemap` if a crash from an OTA bundle needs reading. Native (iOS dSYM / Android NDK)
symbols are not uploaded yet: add `uploadNativeSymbols: true` to the plugin options if native crashes need them.

## Website page views (pawpi.info, public pages only)

The web app counts page views on public pages (`isPublicPath`: home, landing pages, legal, support) with a
first-party, cookieless beacon. No PostHog script runs in the browser, so the strict CSP and the
no-third-party test stay as they are.

- Browser: `src/lib/telemetry/usePublicPageview.js` (called from `root.tsx`) sends `navigator.sendBeacon` to
  `POST /api/telemetry/pageview` with `{sid, path, ref, utm, lang}`. `sid` is a UUIDv7 in `sessionStorage`
  (one tab), never a cookie. Nothing is sent when the browser has Global Privacy Control or Do Not Track on.
- Server: `src/lib/telemetry/webPageview.js` validates the path against `isPublicPath`, keeps only the
  referrer domain and `utm_*` keys, adds `$device_type` from the user agent, and forwards a `$pageview`
  through the same PostHog shipper (`$process_person_profile=false`, `$geoip_disable=true`, no IP).
  Rate-limited to 60/min per client; always answers 204 so it can't be used to probe.
- In PostHog: **Web analytics** reads these `$pageview` events (filter `source = web`).
- Kill switch: `POSTHOG_WEB_ENABLED=false` on the Railway web service. It also needs `POSTHOG_PROJECT_TOKEN`.

## Business websites and AI agents (/sitio, /sitios.json, /openapi.json, /mcp)

The business sites ship no client script, so they are counted **server-side** in `businessSites.js` and
`agentDirectory.js` through `src/lib/telemetry/siteTraffic.js`:

- People: `$pageview` with `source = business_site`, `site_slug`, `provider_id`, `format` (html/pet), referrer
  domain, utm tags, device type, `page_lang` and `country` (from `cf-ipcountry`, when the CDN sends it).
  `distinct_id` is a daily-rotating salted hash (in-memory salt, new every UTC day) of the network key, user agent
  and site: unique visitors per site per day, no cross-day or cross-site tracking. Shows in PostHog Web analytics.
- Agents and bots: `agent_request` with `agent_name` (ChatGPT, Claude, Perplexity, Google, ...), `agent_type`
  (`ai_agent` live answer, `ai_search` AI index, `ai_training`, `search`, `preview`, `other`, `browser`), `format`
  (html/pet/markdown/llms/json/directory/openapi/mcp), `site_slug`, and for MCP `mcp_method` / `mcp_tool` (never
  arguments). `distinct_id = agent:<name>`.
- HEAD requests are not counted. Pages served from a CDN cache never reach the server and are not counted.
- Same kill switch: `POSTHOG_WEB_ENABLED=false`.
- AI referrals: a person arriving from an AI assistant (referrer chatgpt.com, perplexity.ai, claude.ai, gemini, copilot,
  meta.ai, grok, deepseek... or `utm_source=chatgpt.com`) gets `ai_referrer=<name>` on `$pageview`, on both pawpi.info
  pages and business sites. Report per business with a breakdown on `site_slug`.
- AI impressions: `/sitios.json` and MCP `tools/call` answers record `result_slugs` (first 20) and `result_count`, i.e. how
  often each business was shown to an assistant. Per business: HogQL `arrayJoin(JSONExtractArrayRaw(properties.result_slugs))`.
- New public site routes (city/category pages, etc.) should call `trackSiteRequest(c.req.raw, {format, slug, providerId})`.
