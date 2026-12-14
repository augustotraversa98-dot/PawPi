// Client-telemetry REGISTRY: the single allowlist behind POST /api/telemetry/events
// (contract: docs/observability/night-run/01-TELEMETRY-CONTRACT.md).
//
// PLAIN DATA, NO IMPORTS, on purpose. The mobile app mirrors this file BYTE-FOR-BYTE as
// anything/apps/mobile/src/telemetry/registry.js (a web test fails if the two ever differ). To add a screen,
// tap target, feature, form or funnel step: edit THIS file, then copy it over the mobile one. Never edit only one.
//
// Unknown event / prop key / screen / target / feature / funnel / step => the server DROPS the event. Regexes are
// stored as source strings so the file stays trivially copyable; the validator (ingestSchema.js) compiles them.

export const REGISTRY_VERSION = 1;

// -- identity / envelope ---------------------------------------------------------------------------------
export const PLATFORMS = ['ios', 'android', 'web'];

// -- events (contract order) ---------------------------------------------------------------------------
export const EVENT_NAMES = [
  'session_start',
  'session_end',
  'screen_view',
  'tap',
  'form_step',
  'api_call',
  'error',
  'nav_unexpected_redirect',
  'perf_startup',
  'perf_screen_ready',
  'feature_used',
  'funnel_step',
  'opt_out',
  'auth_diag',
  'reminder_alarms',
  'nudge_check',
  'screen_time',
  'screen_flow',
  'voice_convo',
];

// -- screens -------------------------------------------------------------------------------------------
// A screen is a ROUTE TEMPLATE, never a concrete URL. Conversion rule from a file under
// anything/apps/mobile/src/app:
//   1. drop the extension (.jsx/.tsx/.js/.ts);
//   2. drop group segments "(tabs)" (they are not part of the URL);
//   3. a trailing "index" collapses into its folder ("business/index" -> "/business", "index" -> "/");
//   4. every dynamic segment "[id]" / "[...rest]" becomes ":id" (there are none today);
//   5. prefix "/".
//   src/app/(tabs)/health.jsx -> /health     src/app/(tabs)/index.jsx -> /     src/app/index.jsx -> /
//   src/app/(tabs)/more/settings.jsx -> /more/settings     src/app/service/place.jsx -> /service/place
//   src/app/+not-found.tsx -> /+not-found
// Not screens (excluded): *.test.*, _layout.*, non-code files (AUTH_FLOW.md) and (tabs)/tabsConfig.js (a helper).
// "unknown" is the bounded bucket for a pathname the client cannot map; the client MUST NOT send a raw path.
export const SCREENS = [
  '/',
  '/+not-found',
  '/app/auth-callback',
  '/auth/expo-web-success',
  '/business',
  '/business-adoption',
  '/business/bookings',
  '/business/messages',
  '/business/profile',
  '/business/settings',
  '/business/share-offers',
  '/business/visit',
  '/business/visit-summary',
  '/chat',
  '/clinic-invite',
  '/create-walk',
  '/emergency-card',
  '/event-create',
  '/event-detail',
  '/events',
  '/follows',
  '/forum-compose',
  '/forum-thread',
  '/health',
  '/household',
  '/insurance-policy',
  '/lost-found',
  '/memories',
  '/messages',
  '/more',
  '/more/community',
  '/more/data-access',
  '/more/hub',
  '/more/profile',
  '/more/profile-edit',
  '/more/reminders',
  '/more/settings',
  '/nearby-walks',
  '/notifications',
  '/nutrition',
  '/onboarding',
  '/onboarding-photo',
  '/onboarding-photo-preview',
  '/pet-profile',
  '/pet-sharing',
  '/post',
  '/provider-chat',
  '/provider-messages',
  '/quick-add',
  '/rx-fulfillment',
  '/search',
  '/service/activity',
  '/service/adoption',
  '/service/booking-summary',
  '/service/daycare',
  '/service/discover',
  '/service/following',
  '/service/grooming',
  '/service/insurance',
  '/service/my-claims',
  '/service/past-bookings',
  '/service/pet-friendly',
  '/service/place',
  '/service/places',
  '/service/provider',
  '/service/provider-post',
  '/service/shop',
  '/service/sitting',
  '/service/telehealth',
  '/service/telehealth-call',
  '/service/training',
  '/service/transport',
  '/service/vet',
  '/service/walking',
  '/services',
  '/shop-search',
  '/sitter-visits',
  '/training',
  '/transport-track',
  '/vet-business-access',
  '/voice',
  '/walk-live',
  '/walker-history',
  '/walker-walks',
  '/weekly-digest',
  '/welcome',
  '/welcome-back',
  '/wrapped',
  'unknown',
];

// -- tap targets ---------------------------------------------------------------------------------------
// A target is a STABLE KEY (never visible text). Pattern for every key (the client lower-cases testID /
// accessibilityLabel keys and turns "-" into "_" before looking them up). A target NOT in TAP_TARGETS is dropped
// by the server; this is a documented SEED, grown by editing the registry (see the header).
export const TAP_TARGET_PATTERN = '^[a-z][a-z0-9_]{0,39}$';
export const TAP_TARGETS = [
  // navigation
  'tab_home',
  'tab_health',
  'tab_services',
  'tab_training',
  'tab_more',
  'back',
  'close',
  'search_open',
  'notifications_open',
  'settings_open',
  // welcome / auth / onboarding
  'welcome_signup',
  'welcome_signin',
  'welcome_continue',
  'auth_google',
  'auth_apple',
  'auth_submit',
  'onboarding_next',
  'onboarding_back',
  'onboarding_skip',
  'onboarding_done',
  'onboarding_photo_pick',
  // pets + health
  'add_dog',
  'edit_dog_save',
  'edit_profile_save',
  'health_add_log',
  'health_track_open',
  'health_log_save',
  'routine_add',
  'routine_save',
  // services / booking / shop
  'services_search',
  'services_category',
  'provider_open',
  'provider_book',
  'booking_confirm',
  'shop_add_to_cart',
  'shop_checkout',
  // social
  'post_create',
  'post_like',
  'post_comment',
  'follow_toggle',
  'share',
  // settings
  'language_toggle',
  'telemetry_toggle',
  'sign_out',
];

// -- features ------------------------------------------------------------------------------------------
export const FEATURES = [
  'add_dog',
  'edit_dog',
  'edit_profile',
  'health_log',
  'routine',
  'booking',
  'shop_checkout',
  'post',
  'comment',
  'follow',
  'search',
  'share_pet',
  'emergency_card',
  'lost_found',
  'telehealth',
  'adoption',
  'insurance',
  'walk_schedule',
  'walk_live',
  'nutrition',
  'wrapped',
  'weekly_digest',
  'household',
  'pet_sharing',
  'language_change',
  'push_opt_in',
  'qr_scan',
  'vet_record',
  'discover',
  'places',
];

// -- forms ---------------------------------------------------------------------------------------------
// form_step { form, step, action }: `form` is a registry key, `step` a short key matching FORM_STEP_PATTERN.
export const FORMS = [
  'onboarding',
  'add_dog',
  'edit_dog',
  'edit_profile',
  'routine',
  'booking',
  'sign_in',
  'sign_up',
  'health_log',
  'post_compose',
  'forum_compose',
  'event_create',
  'walk_create',
  'review',
  'lost_report',
  'claim',
  'other',
];
export const FORM_STEP_PATTERN = '^[a-z][a-z0-9_]{0,39}$';
export const FORM_ACTIONS = ['view', 'complete', 'abandon', 'error'];

// -- funnels (ORDERED steps; contract "Named funnels") -------------------------------------------------------
export const FUNNELS = {
  activation: [
    'welcome_view',
    'signup_or_oauth_start',
    'auth_done',
    'onboarding_photo',
    'onboarding_dog_details',
    'onboarding_done',
    'first_post',
    'first_health_log',
  ],
  services: ['services_tab', 'discover_view', 'provider_view', 'booking_start', 'booking_done'],
  health_logging: ['health_tab', 'track_open', 'log_saved'],
  routines: ['routines_open', 'routine_form_open', 'routine_saved'],
  // Voice tab: a take with words, then where it went (search straight away, a search Claude found at Review, or Quick add).
  voice: ['voice_take', 'voice_search', 'voice_search_review', 'voice_log'],
};

// -- areas (mirror of src/lib/telemetry/areas.js AREAS; a test keeps them equal) -----------------------------
export const AREAS = [
  'auth',
  'pets',
  'feed',
  'health',
  'services',
  'providers',
  'booking',
  'payments',
  'shop',
  'forum',
  'walks',
  'messages',
  'training',
  'adoption',
  'insurance',
  'telehealth',
  'notifications',
  'admin',
  'telemetry',
  'other',
];

// -- buckets / enums -----------------------------------------------------------------------------------
// Durations in ms: <100, <300, <1000, <3000, <10000, >=10000.
export const MS_BUCKETS = ['lt100', 'lt300', 'lt1000', 'lt3000', 'lt10000', 'gte10000'];
// session_end duration in seconds: <10, <60, <300, <900, <3600, >=3600.
export const DURATION_S_BUCKETS = ['lt10', 'lt60', 'lt300', 'lt900', 'lt3600', 'gte3600'];
export const STATUS_CLASSES = ['1xx', '2xx', '3xx', '4xx', '5xx', 'unknown'];
export const ERROR_KINDS = ['js', 'promise', 'render', 'network', 'api'];
// Why the app landed on onboarding/welcome unexpectedly (nav_unexpected_redirect.reason).
export const NAV_REDIRECT_REASONS = ['onboarding_guard', 'welcome_guard', 'session_expired', 'deeplink', 'other'];

// auth_diag.kind: why a session was cleared, and whether the sign-in token really reached the Keychain.
// Anonymous diagnostics for the "logged out every time" class of bug; never carries a token, id or email.
//   session_cleared_*  : the app dropped the session — by a 401 that carried the server's `session_expired`
//                        code (`code`), by a 401 without the code confirmed dead by one re-check (`recheck`),
//                        or by the launch gate on a 401 / 403 (`launch_401`, `launch_403`).
//   recheck_alive      : a 401 without the code was NOT a dead session (the re-check said the session is fine).
//   keychain_*         : after sign-in the token is written, read back and compared (one retry on a mismatch).
//                        `keychain_retried_ok`: the immediate retry stuck. `keychain_saved_on_resume`: both tries
//                        failed, and the write landed when the app next came back to the foreground.
//   launch_*           : the cold-launch Keychain read found a stored token / found none, or why it found none:
//                        `launch_read_timeout` (the 3 s guard fired) / `launch_read_error` (the read threw).
//                        `launch_401_no_bearer`: the launch pets read got a 401 on a request that went out WITHOUT
//                        a token (not a verdict on the stored session; it is re-checked, not cleared).
//   cleared_age_*      : how old the stored token was when the session was cleared (since sign-in or its last
//                        refresh): lt1d / lt7d / lt30d / ge30d / unknown (stored before 1.0.5). With the rolling
//                        refresh a healthy session is under a day old, so ge30d = genuine expiry and lt1d/lt7d =
//                        the server rejected a young token.
//   token_refreshed    : the rolling-refresh token from the server was stored.
export const AUTH_DIAG_KINDS = [
  'session_cleared_code',
  'session_cleared_recheck',
  'session_cleared_launch_401',
  'session_cleared_launch_403',
  'recheck_alive',
  'keychain_ok',
  'keychain_write_failed',
  'keychain_readback_mismatch',
  'keychain_retried_ok',
  'keychain_saved_on_resume',
  'launch_token_found',
  'launch_no_token',
  'launch_read_timeout',
  'launch_read_error',
  'launch_401_no_bearer',
  'cleared_age_lt1d',
  'cleared_age_lt7d',
  'cleared_age_lt30d',
  'cleared_age_ge30d',
  'cleared_age_unknown',
  'token_refreshed',
];

// reminder_alarms.count: how many local notifications are pending on the phone (a bare number; no id, no text).
// iOS keeps at most 64, so three digits are plenty.
export const ALARM_COUNT_PATTERN = '^[0-9]{1,3}$';
// nudge_check counts: how many of the phone's REPEATING local notifications look the same (bare numbers; no id, no text).
export const NUDGE_COUNT_PATTERN = '^[0-9]{1,3}$';
// nudge_check.result: whether the phone's list of pending / shown notifications could be read.
export const NUDGE_CHECK_RESULTS = ['ok', 'list_failed', 'shown_failed'];
// voice_convo.ending: how one Voice-tab conversation ended. form / search: the owner's words went to Quick add or to
// search. discarded: it was thrown away (Cancelar, or nothing was said). abandoned: the microphone or the network gave
// out mid-conversation. No words, no topic, no pet, nothing tied to a record.
export const VOICE_CONVO_ENDINGS = ['form', 'search', 'discarded', 'abandoned'];
// voice_convo.turns: how many turns the owner took, in buckets (the registry has no number type, and an exact count on a
// rare conversation is closer to an identifier than a count).
export const VOICE_CONVO_TURNS = ['0', '1', '2-3', '4-6', '7+'];
// error.code: a short machine code (HTTP status, error class name, ...), never a message.
export const ERROR_CODE_PATTERN = '^[A-Za-z0-9_.-]{1,32}$';
// api_call.route: a ROUTE TEMPLATE ("/api/pets/:id/profile", params spelled :id) or a bounded fallback token.
export const ROUTE_PATTERN = '^(?:(?:/[a-z0-9_:*.-]{1,40}){1,8}|unknown|unmatched|overflow)$';

// species: the ACTIVE pet's species key (0178, "any-pet"), so screen views, features and funnels can be split by pet type.
// Optional everywhere (a session before the first pet has none). Mirrors lib/species.js SPECIES_KEYS (a test checks).
export const SPECIES = ['dog', 'cat', 'bird', 'horse', 'reptile', 'small_mammal', 'fish', 'other'];

// -- per-event prop schema ---------------------------------------------------------------------------
// type: 'bool' | 'enum' (value must be in `values`) | 'pattern' (short safe string matching `pattern`).
// Every listed prop is REQUIRED unless `optional: true`. Any prop not listed => the event is dropped.
// Prop KEYS must also stay clear of the server's PII-looking key rule (email|name|pet|handle|user|address|phone|
// text|password|token|lat|lng|location|ip, case-insensitive); a test enforces it on this table.
export const PROP_SCHEMA = {
  session_start: { cold: { type: 'bool' } },
  // last_screen: the screen the person was on when the app went to the background (where people leave the app).
  session_end: {
    duration_s_bucket: { type: 'enum', values: DURATION_S_BUCKETS },
    last_screen: { type: 'enum', values: SCREENS, optional: true },
  },
  screen_view: {
    screen: { type: 'enum', values: SCREENS },
    species: { type: 'enum', values: SPECIES, optional: true },
  },
  tap: { target: { type: 'enum', values: TAP_TARGETS }, screen: { type: 'enum', values: SCREENS } },
  form_step: {
    form: { type: 'enum', values: FORMS },
    step: { type: 'pattern', pattern: FORM_STEP_PATTERN },
    action: { type: 'enum', values: FORM_ACTIONS },
  },
  api_call: {
    area: { type: 'enum', values: AREAS },
    route: { type: 'pattern', pattern: ROUTE_PATTERN },
    status_class: { type: 'enum', values: STATUS_CLASSES },
    ms_bucket: { type: 'enum', values: MS_BUCKETS },
  },
  error: {
    kind: { type: 'enum', values: ERROR_KINDS },
    screen: { type: 'enum', values: SCREENS },
    code: { type: 'pattern', pattern: ERROR_CODE_PATTERN, optional: true },
  },
  nav_unexpected_redirect: {
    from: { type: 'enum', values: SCREENS },
    to: { type: 'enum', values: SCREENS },
    reason: { type: 'enum', values: NAV_REDIRECT_REASONS },
  },
  perf_startup: { ms_bucket: { type: 'enum', values: MS_BUCKETS } },
  perf_screen_ready: {
    screen: { type: 'enum', values: SCREENS },
    ms_bucket: { type: 'enum', values: MS_BUCKETS },
  },
  feature_used: {
    feature: { type: 'enum', values: FEATURES },
    species: { type: 'enum', values: SPECIES, optional: true },
  },
  // funnel/step pair is cross-checked against FUNNELS by the validator.
  funnel_step: {
    funnel: { type: 'enum', values: Object.keys(FUNNELS) },
    step: { type: 'pattern', pattern: '^[a-z][a-z0-9_]{0,39}$' },
    species: { type: 'enum', values: SPECIES, optional: true },
  },
  opt_out: {},
  // Time spent on one screen, sent when the person leaves it (another screen, or the app goes to the background).
  screen_time: {
    screen: { type: 'enum', values: SCREENS },
    duration_s_bucket: { type: 'enum', values: DURATION_S_BUCKETS },
  },
  // One step between two screens (the paths people take). Route templates only, never a concrete URL.
  screen_flow: { from: { type: 'enum', values: SCREENS }, to: { type: 'enum', values: SCREENS } },
  auth_diag: { kind: { type: 'enum', values: AUTH_DIAG_KINDS } },
  reminder_alarms: { count: { type: 'pattern', pattern: ALARM_COUNT_PATTERN } },
  // daily_before / daily_after: daily nudges pending before / after the app removed copies; same_pending / same_shown:
  // the largest group of repeating notifications with the same text, pending / already shown. Numbers only.
  nudge_check: {
    daily_before: { type: 'pattern', pattern: NUDGE_COUNT_PATTERN },
    daily_after: { type: 'pattern', pattern: NUDGE_COUNT_PATTERN },
    same_pending: { type: 'pattern', pattern: NUDGE_COUNT_PATTERN },
    same_shown: { type: 'pattern', pattern: NUDGE_COUNT_PATTERN },
    result: { type: 'enum', values: NUDGE_CHECK_RESULTS },
  },
  // One Voice-tab conversation, counted when it ends: how it ended, how many turns the owner took, and whether any of
  // those turns was typed rather than spoken. This is what tells us where conversations stall; it carries no words.
  voice_convo: {
    ending: { type: 'enum', values: VOICE_CONVO_ENDINGS },
    turns: { type: 'enum', values: VOICE_CONVO_TURNS },
    typed: { type: 'bool' },
  },
};

// -- envelope patterns -------------------------------------------------------------------------------
export const ENVELOPE_PATTERNS = {
  install_id: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', // uuid v4
  session_id: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', // any uuid
  app_version: '^[0-9]{1,3}(?:\\.[0-9]{1,4}){1,3}(?:-[A-Za-z0-9.]{1,12})?$', // 1.2 / 1.2.3 / 1.2.3-beta.1
  build: '^[A-Za-z0-9._-]{1,16}$',
  os_major: '^[0-9]{1,3}$',
  locale: '^[a-z]{2}(?:-[A-Z]{2})?$',
};

// -- limits ------------------------------------------------------------------------------------------
export const LIMITS = {
  maxBodyBytes: 32 * 1024,
  maxEvents: 50,
  maxEventT: 2147483647, // ms since session start; anything bigger is nonsense
};
