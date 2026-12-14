# PawPi — App Privacy "nutrition label" data map

What to declare in App Store Connect → **App Privacy**, derived from the Phase C data-collection
audit (`docs/legal/privacy-policy.md`). This supersedes/expands §9 of
`app-store-connect-content.md` with the push-token and coarse-location items.

> **Anonymous usage & diagnostics telemetry.** From app build 26 (v1.0.2), the first build to ship the
> telemetry, the app sends anonymous product-analytics and diagnostics events (ON by default, opt-out in
> Settings → "Help improve PawPi (anonymous)"). Builds before 26 collect nothing. The authoritative
> description is `docs/privacy/telemetry.md`.
> **Status:** the App Store Connect App Privacy declaration is **already published** with exactly
> **Product Interaction, Performance Data and Other Diagnostic Data** — purpose **Analytics**, **not linked**
> to the user, **not used for tracking**. **Crash Data is not declared.** This file mirrors that declaration.

**Global answers**
- **Tracking:** **No.** No data is used to track you across other companies' apps/sites. iOS privacy
  manifest declares `NSPrivacyTracking: false`. No ATT prompt.
- **Third-party advertising:** **None.** No ad SDKs.
- **Analytics SDK:** **None shipped** — no third-party analytics or crash SDK (`@sentry/react-native` is a
  no-op shim). From build 26 the app has its **own first-party, anonymous** telemetry (events go to PawPi's
  server, then to Grafana Cloud and, from Dec 2026, PostHog EU Cloud as processors, server-side only, with no SDK in the app;
  nothing goes to an ad network) → declared as
  **Usage Data + Diagnostics**, **not linked to identity**, **not used for tracking** (second table below).
- **Data used to link to identity:** every type in the first table below is **Linked** to the user's account.
  The telemetry types in the second table are **Not linked**: they carry only a random `install_id` /
  `session_id` generated on the device, never an account id, email, name, pet, location, IP or advertising id.
- **Account deletion offered:** **Yes** (Settings → Delete account).

## Collected data types (all "App Functionality" purpose)

| Apple category | Specific types | Why |
|---|---|---|
| **Contact Info** | Email address, Name | Account creation, sign-in, transactional email |
| **User Content** | Photos or Videos; Other User Content (pet profiles, health/vet entries, posts, comments, messages, reviews, adoption answers); Customer Support | Core app functionality |
| **Location** | **Precise Location** (nearby, walks, pet-taxi live-share, events, adoption distance, lost & found); **Coarse Location** (optional leaderboard area label) | Location-based features (not tracking) |
| **Identifiers** | User ID; **Device ID** (Expo push token) | Account identity; delivering push notifications |
| **Purchase History** | Orders / bookings / transaction references | Fulfilling purchases of real-world services & goods |
| **Contact Info** | **Physical Address** (shipping address stored on shop orders for physical goods, `orders.shipping_address`) | Fulfilling purchases of physical goods |

## PostHog SDK in the app (Phase 1, Dec 2026) — NOT linked, NOT used for tracking

From the first build that contains `posthog-react-native` (Android 1.0.8 / iOS build 48 onward), and only while the
server sets `POSTHOG_APP_ENABLED=true` AND the user's "Help improve PawPi (anonymous)" switch is ON, the app also runs
the PostHog SDK (EU Cloud, processor) for: **crash and error reports with stack traces** (JS + native crashes),
**masked session replay** (all text, text inputs, images and system pickers masked; no console logs, no network
capture) and **feature flags**. Anonymous: `personProfiles: 'never'`, no `identify()`, GeoIP off, a random PostHog id
that is reset on opt-out. Code: `anything/apps/mobile/src/telemetry/posthogBridge.js`.
**Label changes this requires (apply BEFORE submitting that build):** Apple: add **Diagnostics → Crash Data** and
**Usage Data → Other Usage Data** (session replay), both **Not linked**, purpose **Analytics**, not tracking.
Play: **Crash logs = Yes** (optional, Analytics, not shared). Both are reflected in the tables below.

## Anonymous usage & diagnostics (build 26+) — NOT linked, NOT used for tracking

Declared in App Store Connect as **"Data Not Linked to You"** and **not used to track you**; purpose:
**Analytics** only. Every other purpose (including Advertising and App Functionality) is unchecked.

| Apple category | Specific type | What it is |
|---|---|---|
| **Usage Data** | **Product Interaction** | Screen views (route template, never a URL with ids), taps on registered controls, feature and funnel usage |
| **Diagnostics** | **Performance Data** | Startup, screen-ready and API-latency buckets |
| **Diagnostics** | **Other Diagnostic Data** | App/OS version, platform, language, API status classes, navigation anomalies, client error class names (no message or stack), and counts of reminder notifications on the phone (how many are pending, how many repeat the same text; numbers only, never the text) |
| **Diagnostics** | **Crash Data** | **NEW with the PostHog SDK build.** JS errors and native crashes with message and stack trace (PostHog error tracking) |
| **Usage Data** | **Other Usage Data** | **NEW with the PostHog SDK build.** Masked session replay: screen layout and taps, with all text and images masked |

- **Identifiers is NOT ticked for telemetry.** The random `install_id` is app-generated, kept in the secure
  store, never tied to the account or any device identifier, and not shared with third parties. If Apple
  review pushes back, the conservative alternative is to also tick **Identifiers → Device ID** (not linked,
  not tracking, purpose Analytics).
- **Notification counts (added 2026-12-01; the pending-reminder count has been sent since build 33):** `reminder_alarms` and
  `nudge_check` send bare numbers about the phone's own scheduled notifications. They are app diagnostics, so they fall under the
  already declared **Other Diagnostic Data** (not linked, Analytics): **no new data type, no label change.** The wording of
  privacy policy §5 ("What we collect") gained one bullet for them on 2026-12-01 (see `docs/legal/TEMP-company-identity-revert.md`).
- **Other Diagnostic Data includes client errors:** the app reports JS client errors by **error class name
  only** (no message, no stack). No native crash logs and no crash-reporting SDK are used, which is why
  **Crash Data is not declared**.
- The user can turn it off any time (Settings → "Help improve PawPi (anonymous)"): collection stops and the
  `install_id` is deleted. That choice survives sign-out / account deletion.
- Never collected by telemetry: account id, email, name, pet data, content, messages, search text, location
  (precise or coarse), IP (used only as a salted hash in memory for rate limiting), IDFA/IDFV.
- Retention: no specific period is stated. It is set by the hosting/monitoring provider's plan and is
  deliberately not stated in the privacy policy (`docs/privacy/telemetry.md`).

## Emergency finder flow (added 2026-11-26)

A person who finds a dog can open its tag page on the web and, when the owner's settings allow messages, send a name
(optional), a phone number and/or email address and a message. The details go to the owner and to family members and
caregivers with active access to that dog, in the app and by push notification where their settings allow it, and the
stored details are deleted after 90 days. A hashed form of the sender's internet address is kept to prevent abuse.
Opening a tag page or vet link may also record the visitor's internet address, to limit repeated requests. No location is
requested. Behaviour: `docs/emergency-finder.md`; policy §2, §7 and §9.

The owner chooses whether the tag page and vet links show their phone or email, and whether the tag page shows the
medical profile's emergency contact (off by default).

**Label impact:** declare **Contact Info -> Phone Number** (Linked, App Functionality, not tracking). The app asks for
phone numbers and stores the one a finder sends. Name, Email Address and Other User Content are already declared and cover
the rest. This replaces the earlier mentions of Phone Number as an optional extra. Whether the published App Store Connect
answers already include it has not been checked.

## Third-party services that receive data (accuracy sweep 2026-10-16)

Checked against the code, the production Railway service's variable **names** (values never read) and live
requests to `www.pawpi.info`. **Live** = reachable in the shipped app/backend today and receives data;
**Inactive** = bundled or coded but sends nothing in production; **Not used** = dead code or removed. Policy
Section 8 (EN + ES) lists exactly the **Live** rows. Full evidence and the open items:
`docs/legal/accuracy-sweep-2026-10-16.md`. This is a factual inventory, not legal advice.

| Service | Status | What it receives | In policy §8 |
|---|---|---|---|
| **Supabase** (Postgres + Storage) | **Live** | All app data; uploaded photos/docs/video via `POST /api/upload` (public `media` bucket, private bucket for medical/chat files) | Yes (now says "database and file storage") |
| **PostHog** (EU Cloud, Frankfurt) | **Live** (server forwarding from Dec 2026; app SDK from the PostHog SDK build, when `POSTHOG_APP_ENABLED=true`) | Server: the same anonymous telemetry events as Grafana, and Claude-call metadata (model, tokens, latency; no content). App SDK: anonymous crash/error reports, masked session replay, feature-flag checks; IP in transit (GeoIP off) | **Add** (EN + ES) |
| **Railway** | **Live** | Hosting; requests in transit | Yes |
| **Cloudflare** | **Live, proxied.** `www.pawpi.info` (incl. `/api/*`) and the apex answer from Cloudflare (`server: cloudflare`, `cf-ray`, Cloudflare IPs, `cf-cache-status: DYNAMIC`). | Every request to the site and API passes through Cloudflare in transit: IP address and request content. | Yes (added) |
| **Expo push** (+ APNs/FCM behind it) | **Live** | Push token, notification content | Yes (now notes Apple/Google push) |
| **Expo Updates** (`u.expo.dev`) | **Live** | Update ids, platform, channel, random client id, IP | Yes |
| **MercadoPago** | **Live.** `MP_*` variables are set on production. | Order amount/status/reference; payment details entered directly with MercadoPago | Yes (now named alone) |
| **Resend** | **Live.** `EMAIL_API_KEY`/`EMAIL_FROM` set; the only email adapter. | Recipient email address and message content (password reset, digests) | Yes |
| **Grafana Cloud** | **Live.** `GRAFANA_LOKI_*` and `OTEL_*` set. | Anonymous app events; server request records (route template, status, duration, request id) and trace spans with IP/query/URL ids scrubbed | Yes (server records sentence added to §5) |
| **Daily.co** | **Live** (`VIDEO_PROVIDER` + `VIDEO_API_KEY` set; telehealth WebView). | Account display name, live audio/video, in-call chat, screen share, IP. Room is private; no recording. | Yes |
| **Sign in with Apple / Google** | **Live.** `AUTH_APPLE_*` and `AUTH_GOOGLE_*` set; the Welcome buttons appear only when configured. | Basic profile (name, email incl. Apple private relay) and token verification | Yes (added; was in §2 but missing from §8) |
| **Apple Maps / Apple geocoder** (iOS system) | **Live on iPhone.** `react-native-maps` uses `PROVIDER_DEFAULT` (Apple Maps) and `expo-location` reverse-geocoding uses Apple's geocoder. | Map area viewed; coordinates to turn into a street address | Yes (added, within the Apple entry) |
| **OpenStreetMap Nominatim** | **Live.** Services Discover "search a location", from the device on explicit submit. | Typed place text, IP, a PawPi User-Agent | Yes |
| GitHub (`GITHUB_DISPATCH_TOKEN`) | **Live, internal ops only.** Observability alert-to-autofix loop. | Alert payloads (route/metric text), no user data. The workflow it starts (`claude-autofix.yml`) runs Claude Code, so Anthropic receives the allow-listed alert fields and the repository files the model reads; no production data or logs are given to it. | No (not user data) |
| **RevenueCat** (`react-native-purchases`) | **Inactive.** `Purchases.configure` is only reachable from an unused hook; no RevenueCat keys in the EAS `production` profile; no webhook route. | Nothing today | No |
| **Anthropic (Claude)** AI document reading | **Live** (updated 2026-11-25): `ANTHROPIC_API_KEY` is set on production (owner's statement; not re-read from Railway). `POST /api/vet-record/documents/extract` runs automatically after the app saves a Vet Record document. | The uploaded file (base64) with its media type, a fixed extraction prompt and a fixed field schema (`utils/enrichment/petRecords.js`). No name, email, account id, pet name or file name is added; the document itself may contain any of them. | Yes (added) |
| **AssemblyAI** speech-to-text (voice entry) | **Live from 2026-12-10** when `ASSEMBLYAI_API_KEY` is set (it was set that day): `POST /api/smart-entry/transcribe` → AssemblyAI Sync API, EU region (`ASSEMBLYAI_REGION`). | The voice take (≤ 60 s, M4A/WAV) and the pets' names as spelling hints. Held in memory, never stored or logged by PawPi, for every user whatever their insights choice. Only an anonymous daily take counter per provider is kept (0190). | Yes (§4, §8, §9; added 2026-12-10) |
| **ElevenLabs / Deepgram** speech-to-text (alternatives) | **Standby.** Used only if `SMART_ENTRY_STT_PROVIDER` picks one or AssemblyAI's key is unset and theirs is set. One provider at a time. | Same as AssemblyAI. | Yes (§8, kept so a switch needs no policy change) |
| **Cartesia** text-to-speech (PawPi's spoken lines) | **Live once `CARTESIA_API_KEY` + a `CARTESIA_VOICE_ID*` are set** (startups grant, 2026-12-14): `POST /api/smart-entry/speak` and `POST /api/providers/[id]/voice/speak` → `https://api.cartesia.ai/tts/bytes` (Sonic, `CARTESIA_TTS_MODEL`). Chosen on its own when its key is set; `SMART_ENTRY_TTS_PROVIDER` overrides. | Only the short line PawPi wrote (≤ 240 characters), which may contain a pet's name. Never a recording, a record or a client list. Neither the line nor the audio is stored or logged; the log line carries outcome, length and latency only. | Yes (§4, §8, §9; added 2026-12-14) |
| **Cartesia** voice agent (the Voice tab's spoken conversation) | **Built, switched off** (`SMART_ENTRY_VOICE_AGENT`, 2026-12-14). With it on and `CARTESIA_AGENT_ID` + `CARTESIA_AGENT_MODEL` set, `POST /api/smart-entry/voice-agent/session` mints a 5-minute `agent`-grant token and the app opens `wss://api.cartesia.ai/v1/agents/websocket/<agent>`. Off, the conversation runs on `POST /api/smart-entry/converse` (Claude) as it does today. | The audio of what the owner says, the text of both sides, and the parts of the pet's file the agent needs to ask the right question (pet's name, what is missing or overdue). Never contact details, a client list or a record the owner did not bring up. The agent writes nothing: it proposes the form, the owner saves it. The token and the conversation are never logged; the log line carries outcome and latency only. | Yes (§4, §8, §9; added 2026-12-14) |
| **AssemblyAI / ElevenLabs** text-to-speech (alternatives) | **Standby.** Used only if `SMART_ENTRY_TTS_PROVIDER` names one, or Cartesia's key is unset and theirs is set. One provider at a time. | Same as Cartesia. | Yes (§8, kept so a switch needs no policy change) |
| **Anthropic (Claude)** Quick add text | **Live where Smart Entry is on** (`SMART_ENTRY_ENABLED` + allowlist). `POST /api/smart-entry/parse` and `history-edit`. | The typed or transcribed sentence, the pets' species / birthday / names, a fixed prompt. Not stored by PawPi unless the person saves the proposed records. | Yes (§4, §8; added 2026-12-10) |
| **Google Maps Platform** (Places enrichment, browser map picker) | **Inactive.** `GOOGLE_PLACES_API_KEY` is not set on production; `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` is not set, so the provider-dashboard map picker renders nothing. Android shows a "coming soon" map placeholder (no Google key). | Nothing today | **Removed** |
| **Binance Pay** | **Inactive.** Adapter exists; `BINANCE_PAY_API_*` not set on production, routes answer 503 "not configured". | Nothing today | **Removed** |
| **Stripe** | **Not used.** Only a platform scaffold (`src/__create/stripe.ts`) that nothing imports; no Stripe key. | Nothing | **Removed** |
| **Uploadcare / `api.anything.com`** | **Not used.** Real uploads go to Supabase Storage. `utils/upload.js` (the `api.anything.com` helper) had no importers and was deleted; `@uploadcare/upload-client` in the mobile `package.json` is an unused leftover. | Nothing | **Removed** |
| **Google Fonts** and **Font Awesome kit** | **Removed from public pages in this PR.** Nunito/JetBrains Mono are now self-hosted; the Font Awesome Pro kit was loaded in `root.tsx` for every page but no `fa-` icon is used anywhere (and the CSP did not even allow its stylesheet). Verified no third-party request on `/`, `/privacy`, `/terms`, `/eula`, `/support`, `/account/signin`, `/p/tag/*`. | Was: visitor IP to Google / Font Awesome | n/a (no longer happens) |

If RevenueCat, Google Maps, Binance Pay or an uploads vendor is switched on later, update this table,
policy §2/§8 (EN + ES) and the App Store label first.

### Label impact (for the App Store Connect owner)

- **Cloudflare / Railway / Supabase / Resend / MercadoPago:** processors for data already declared; no new data type.
- **Daily.co:** live audio/video/chat are real-time and not recorded; Apple excludes data not kept longer than needed
  to serve the request, so no change is strictly required. Conservative option: **User Content → Audio Data**,
  Linked, App Functionality.
- **Expo Updates:** random client id + IP, no account link. Conservative option: **Identifiers → Device ID**, Not linked,
  App Functionality.
- **Nominatim:** a typed place name is not the user's location. Borderline **Search History** (Not linked,
  App Functionality); conservative option is to declare it.
- **Cartesia (voice agent, off):** a live conversation is the one place where more than a line goes out — the owner's
  voice, both sides of the talk, and the few fields the agent needs to ask the next question. It is behind a switch that
  is off, and the policy says so before it is turned on, not after.
- **Cartesia / AssemblyAI / ElevenLabs (spoken lines):** only PawPi's own short line leaves our server, and the audio
  that comes back is played and deleted. No new Apple or Play data type: it is not the user's content, and the only
  personal detail it can carry (a pet's name) is already declared under User Content.
- **AssemblyAI / ElevenLabs / Deepgram (voice entry):** a voice take leaves the device for transcription and is not kept.
  Conservative choice, same as Daily: declare **User Content → Audio Data**, Linked, App Functionality (already in the
  table below). Play declares it as **Audio → Voice or sound recordings, ephemeral**.
- **Anthropic (live):** uploaded vet documents map to the already-declared **Photos or Videos / Other User Content**
  (Linked, App Functionality), so no new data type. A document can show phone numbers; see the optional
  **Contact Info → Phone Number** row below.
- **RevenueCat:** none today. If it goes live: **Purchases → Purchase History** and
  **Identifiers → User ID / Device ID**.

## Explicitly NOT collected / declared
- **Financial Info (card/wallet):** handled by the payment processor (MercadoPago; Binance Pay and Stripe are
  not live), **not stored by PawPi** → declare **Purchase History**, not Payment Info.
- **Health & Fitness (Apple category):** **No** — that category is the *user's own* health via
  HealthKit, which PawPi does not use. Pet health data is declared as **User Content**.
- **Diagnostics / Usage Data:** **Declared, not linked** from build 26 (table above) — anonymous
  first-party telemetry only. (Builds before 26 collect none.)
- **Crash Data:** **Not declared.** No crash-reporting SDK; native crash logs are not collected by PawPi.
- **Advertising Data, Tracking:** **None.**
- **Browsing History, Sensitive Info, Contacts:** **None.**
- **Search History (Apple):** **None declared.** Search text typed in the app (people, places, services, and the
  Services "search a location" query to OpenStreetMap Nominatim) is used only to answer that search and is not stored,
  which Apple's optional-disclosure rules exempt (see the third-party table above for the borderline call).
  **Google Play is different:** it has no such exemption and instead has an "ephemeral" flag, so the Play form
  declares **App activity → In-app search history: collected, processed ephemerally** (see the Google Play
  section below).

## Notes for the reviewer form
- Location is requested only for nearby features and the app works with location denied.
- The push-token "Device ID" is collected only if the user enables notifications, and is deleted when
  they disable notifications or delete their account.
- Telemetry: keep the iOS privacy manifest (`PrivacyInfo.xcprivacy`) consistent with the published
  declaration (Product Interaction, Performance Data, Other Diagnostic Data) and the resulting label showing
  Usage Data + Diagnostics as "Data Not Linked to You". `NSPrivacyTracking` stays `false` (no ATT prompt).
- The live privacy policy needs the matching "Anonymous usage and diagnostics data" paragraph (EN + ES draft in
  `docs/privacy/telemetry.md` §5) — a human action after legal review.
- Keep this map in sync with `docs/legal/privacy-policy.md` §7 (subprocessors) and §2 (data collected)
  whenever data practices change.

## FINAL recommended App Privacy label (apply in App Store Connect)

Global: **Data used to track you: No.** Third-party advertising: none. Account deletion offered: Yes.
Every "Linked" row below is linked to the user's account; every purpose not listed is unchecked.
Items marked **NEW vs. this doc before the sweep** are changes you may need to make.

### Required (declare these)

| Data type (Apple category → type) | Linked to user? | Purpose | Notes |
|---|---|---|---|
| Contact Info → Email Address | Linked | App Functionality | Sign-up / Sign in with Apple, Google |
| Contact Info → Name | Linked | App Functionality | |
| Contact Info → Phone Number | Linked | App Functionality | Owner's finder contact, emergency contact and vet phone numbers; a finder's number sent from the tag page |
| Contact Info → **Physical Address** | Linked | App Functionality | **NEW vs. this doc before the sweep.** Shipping address saved on physical-goods orders. Previously folded under Purchase History. |
| User Content → Photos or Videos | Linked | App Functionality | Pet photos, posts, health-check images, daily moments, documents |
| User Content → Other User Content | Linked | App Functionality | Pet profiles, health/vet entries, posts, comments, messages, reviews, adoption answers |
| User Content → Customer Support | Linked | App Functionality | |
| Location → Precise Location | Linked | App Functionality | Nearby, walks, pet-taxi live-share, events, adoption distance, lost and found |
| Location → Coarse Location | Linked | App Functionality | Optional leaderboard area label |
| Identifiers → User ID | Linked | App Functionality | |
| Identifiers → Device ID | Linked | App Functionality | Expo push token (only if notifications are enabled) |
| Purchases → Purchase History | Linked | App Functionality | Orders, bookings, payment references |
| Usage Data → Product Interaction | **Not linked** | Analytics | Anonymous telemetry (build 26+); already published |
| Diagnostics → Performance Data | **Not linked** | Analytics | Already published |
| Diagnostics → Other Diagnostic Data | **Not linked** | Analytics | Already published |
| Diagnostics → **Crash Data** | **Not linked** | Analytics | **NEW with the PostHog SDK build** (error tracking with stack traces, native crashes) |
| Usage Data → **Other Usage Data** | **Not linked** | Analytics | **NEW with the PostHog SDK build** (masked session replay) |
| Search History → **Search History** (own category in ASC, not under Usage Data) | **Not linked** | Analytics, Product Personalization | **NEW with the anonymous insights code PR (migration 0182).** Each discovery search stores an anonymous demand signal (service type, neighbourhood/city, wanted day / part of day, result range), with no account, device id or search text. Replaces the "None declared" line below once that PR ships. |
| User Content → Other User Content (purpose) | Linked | **add Analytics** | **NEW with 0182.** Pet logs also feed k-anonymous aggregate statistics (≥ 10 owners per cell, opt-out in Settings). Aggregates are not linked; the source data is the same User Content already declared. |

Not declared: Health & Fitness (that category is the person's own HealthKit data),
Financial Info, Advertising Data, Browsing History, Contacts, Sensitive Info.

### Conservative extras (optional; judgement calls, each defensible either way)

| Data type | Linked? | Purpose | Why you might add it |
|---|---|---|---|
| User Content → Emails or Text Messages | Linked | App Functionality | In-app messages with providers/other owners are currently covered by Other User Content; Apple's definition of this type names message content, so a reviewer could ask for it. |
| User Content → Audio Data | Linked | App Functionality | Telehealth video calls (Daily.co) carry live audio, and voice entry sends a short take to the speech-to-text provider (AssemblyAI; ElevenLabs or Deepgram as alternatives). Nothing is recorded or kept, so Apple's "not kept longer than needed" exclusion probably applies; declared to be safe. |
| Identifiers → Device ID (telemetry/updates) | Not linked | Analytics (telemetry) and App Functionality (Expo Updates) | Random `install_id` and Expo's random client id are not device identifiers, but this is the safest reading if review pushes back. |
| Search History → Search History | Not linked | App Functionality | The Services "search a location" text is sent to OpenStreetMap Nominatim. |

## Google Play — Data safety form (added 2026-12-02)

What to enter in Play Console → **App content → Data safety**, derived from the same code audit as the Apple
label above (Android build from `anything/apps/mobile`, server `anything/apps/web`). Keep both in step: a change
to what the app collects updates the Apple table, this table, and privacy policy §2/§8 (EN + ES).

**Google's definitions differ from Apple's in three ways that matter here:**
- **"Shared"** excludes service providers acting for us (Supabase, Railway, Cloudflare, Expo, Resend, Grafana, PostHog,
  Daily, Anthropic, AssemblyAI / ElevenLabs / Deepgram) and transfers the user starts and expects (paying through MercadoPago, posting, messaging,
  sharing a Vet Record with a business, sending an insurance quote request). So **Shared = No** for every type.
- There is **no "linked / not linked"** split. The anonymous telemetry is declared like everything else, with
  purpose **Analytics** and marked **optional** (users can switch it off in Settings).
- **Ephemeral processing** must still be declared as collected, with the ephemeral box ticked.

**Overview answers**
- Collects or shares any required user data types: **Yes**.
- All user data encrypted in transit: **Yes** (every request is HTTPS; the only `http://` strings are Apple Maps
  deep links on iOS).
- Account creation: **Username and password**, and **OAuth** (Sign in with Google, Sign in with Apple).
- Delete-account URL: **`https://www.pawpi.info/support#delete-account`** (in-app path + email path; added by
  the "Delete your account" section on `/support`).
- Users can ask for some data to be deleted without deleting the account: **Yes** (pets, posts, comments, logs
  in the app; anonymous telemetry can be switched off, which also deletes the install ID).
- Advertising ID (App content → Advertising ID): **No.** `react-native-google-mobile-ads` is excluded from
  autolinking (`package.json` → `expo.autolinking.exclude`) and stubbed in `metro.config.js`; no other native
  module declares `com.google.android.gms.permission.AD_ID`. Check each new `.aab` with
  `bundletool dump manifest --bundle app.aab | grep -i AD_ID` (must print nothing).

**Data types** (Coll. = collected; Req. = required vs optional; Eph. = processed ephemerally)

| Play category → type | Coll. | Shared | Req. | Purposes | Eph. | What it is |
|---|---|---|---|---|---|---|
| Personal info → Name | Yes | No | Required | App functionality, Account management | No | Account name / display name |
| Personal info → Email address | Yes | No | Required | App functionality, Account management, Developer communications | No | Sign-up, sign-in, transactional email |
| Personal info → User IDs | Yes | No | Required | App functionality, Account management | No | Account id, username |
| Personal info → Address | Yes | No | Optional | App functionality | No | Shipping address on physical-goods orders |
| Personal info → Phone number | Yes | No | Optional | App functionality | No | Emergency contact, vet, insurance quote, a finder's number |
| Personal info → Race, political, religious, sexual orientation, other | No | | | | | |
| Financial info → User payment info | No | | | | | Card details are entered directly with MercadoPago |
| Financial info → Purchase history | Yes | No | Optional | App functionality | No | Orders, bookings, payment references |
| Financial info → Credit score, Other financial info | No | | | | | See the note on MercadoPago tokens below |
| Health and fitness → Health info, Fitness info | No | | | | | That category is the user's own health; pet health goes under App activity |
| Location → Approximate location | Yes | No | Optional | App functionality | No | `ACCESS_COARSE_LOCATION`; optional leaderboard area label |
| Location → Precise location | Yes | No | Optional | App functionality | No | Nearby, walks, pet-taxi live share, events, adoption distance, lost and found |
| Messages → Emails, SMS or MMS | No | | | | | |
| Messages → Other in-app messages | Yes | No | Optional | App functionality | No | Chats with providers and owners, finder messages |
| Photos and videos → Photos | Yes | No | Optional | App functionality | No | Pet photos, posts, health checks, documents |
| Photos and videos → Videos | Yes | No | Optional | App functionality | No | Post videos, daily moments |
| Audio → Voice or sound recordings | Yes | No | Optional | App functionality | **Yes** | Live audio of vet video calls (Daily.co), never recorded. Voice entry (Quick add, voice search, Historial): a short recording goes through PawPi's server to AssemblyAI (EU) for text; neither PawPi nor the app keeps it, for every user whatever their insights choice (2026-12-10). Only an anonymous daily take counter per provider is kept (0190) |
| Audio → Music files, Other audio files | No | | | | | |
| Files and docs → Files and docs | Yes | No | Optional | App functionality | No | Vet Record uploads (PDFs, images), message attachments |
| Calendar → Calendar events | No | | | | | The app writes reminders to the phone's calendar and reads back only its own PawPi calendar, on the phone (`src/utils/calendarIntegration.js`) |
| Contacts → Contacts | No | | | | | `expo-contacts` is installed but never imported; no contacts permission on Android |
| App activity → App interactions | Yes | No | Optional | Analytics | No | Anonymous telemetry: screens, taps on registered controls, funnels; masked session replay (PostHog SDK build) |
| App activity → In-app search history | Yes | No | Optional | App functionality | **Yes** | Search text sent to our server and the "search a location" text sent to Nominatim; not stored |
| App activity → Installed apps, Other actions | No | | | | | |
| App activity → Other user-generated content | Yes | No | Required | App functionality | No | Pet profiles, pet health records, posts, comments, reviews, adoption answers, lost-and-found reports, support messages |
| Web browsing → Web browsing history | No | | | | | |
| App info and performance → Crash logs | **Yes** (from the PostHog SDK build) | No | Optional | Analytics | No | PostHog error tracking: JS errors and native crashes with stack traces, anonymous, only while "Help improve PawPi" is on |
| App info and performance → Diagnostics | Yes | No | Optional | Analytics | No | App/OS version, platform, language, error type names, notification counts |
| App info and performance → Other app performance data | Yes | No | Optional | Analytics | No | Start-up, screen-load and API timing ranges |
| Device or other IDs → Device or other IDs | Yes | No | Required | App functionality, Analytics | No | Expo push token (FCM behind it) when notifications are on; random telemetry install ID; Expo Updates' random client ID |

**Judgement calls (each defensible; revisit if Google review asks)**
- **Other user-generated content = Required** assumes sign-up creates a dog profile. If that step can be
  skipped, mark it Optional.
- **Audio** is declared (ephemeral) because live call audio leaves the device, even though nothing is stored.
- **Crash logs = Yes** from the PostHog SDK build (matches Apple Crash Data). Before that build it was No: the
  first-party handler (`src/telemetry/errorHooks.js`) still sends only the error type name.
- **Business accounts** store a MercadoPago OAuth connection (`supabase/migrations/0029_payments_foundation.sql`).
  That is a credential, not the user's financial data, so Other financial info stays **No**.

**Account deletion facts behind the URL** (`DELETE /api/account` → `delete_my_account()` / `app_delete_my_account()`,
migrations `0062`, `0142`): the account, profile, owned dogs and everything on them, posts, comments, reactions,
notifications, push tokens, orders and payment records are deleted. **Uploaded files are erased from Supabase Storage
too** (since PR #903 + migration `0165`, applied 2026-12-02): after the delete commits, the API erases every file the
deleted rows referenced, plus each deleted dog's private folder `media-private/pets/<id>/`, except files a SURVIVING row
still uses (checked by `app_media_refs_in_use()`): a member's post kept as "Former member", a sighting on another owner's
lost-dog report, a business's own records. Fail-safe: if that check is unavailable, nothing is erased. Not covered:
public uploads never saved to any row (no owner can be attributed), and accounts deleted before 2026-12-02. Copies
already cached on a device can remain there (public uploads carry `max-age=31536000`); the Supabase Smart CDN drops a
deleted file within about 60 s.

**Families:** the Play target audience is set to adults, so the Families policy does not apply. The terms and the
privacy policy currently say the minimum age is **16**; aligning that is an open owner decision.
