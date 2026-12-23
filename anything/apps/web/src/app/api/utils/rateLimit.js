// PP3 — write rate limiting (pre-launch polish fix-pack; closes the night run's A4 gap).
//
// PawPi had no application-level throttle on writes: one account could post, comment,
// report, follow or book in a tight loop. This adds a small fixed-window limiter on
// the high-risk write endpoints only.
//
// THE STORE IS POSTGRES, ON PURPOSE. The web app runs as several Railway instances
// behind a load balancer, so an in-process Map is per-instance and a caller just
// spreads the burst across replicas. The counter lives in the one thing every
// instance shares — migration 0113's `rate_limit_hits` + `app_rate_limit_hit()`.
//
// THREE RULES THIS FILE KEEPS:
//   1. READS ARE NEVER LIMITED. Only the POST handlers below are wrapped.
//   2. IT FAILS OPEN. Any error — table missing (pre-migration), function missing,
//      connection trouble — is logged once and the write proceeds. A limiter that
//      500s the app it protects is worse than no limiter.
//   3. IT CANNOT POISON THE REQUEST. The counter call runs inside a SAVEPOINT, so a
//      failed query rolls back to the savepoint instead of aborting the request
//      transaction (which withRequestContext would then turn into a blanket 500 —
//      see the comment on withSavepoint).
//
// KNOWN, ACCEPTED LIMITATION: the increment lives in the request transaction, so a
// request that ends in a rollback (an unhandled 500) does not count. Handled 4xx
// responses still commit and still count. Closing that would mean a second
// connection per limited write; not worth it at launch scale, and the failure mode
// is under-counting, never over-counting.

import { withSavepoint } from './requestContext';
import { anonymousSender } from './senderAddress';
import sql from './sql';

/**
 * Is a real request transaction open?
 *
 * porsager exposes `savepoint` on a TRANSACTION handle and never on the pool, and
 * the `sql` proxy forwards property reads to whichever is active — so this is the
 * same signal withSavepoint keys on. Probing the proxy (rather than importing
 * `getActiveTx`) is deliberate: every route unit test mocks `@/app/api/utils/sql`
 * with just a default export, and a named import would make each of them fail to
 * resolve it.
 */
function inRequestTransaction() {
  try {
    return typeof sql.savepoint === 'function';
  } catch {
    return false;
  }
}

/**
 * The buckets. Deliberately generous — this is abuse and cost protection, not a
 * quota; a real person should never see a 429. Tune with evidence after launch.
 *
 * `windowSeconds` is a FIXED window, so the true worst case across a boundary is
 * 2x `limit` in a short span. That is fine at these numbers and keeps the store a
 * single upsert.
 */
export const RATE_LIMITS = {
  // Content creation — the expensive, most abusable writes.
  post_create: { limit: 12, windowSeconds: 300 },
  bark_create: { limit: 30, windowSeconds: 300 },
  // Reports go to a human moderation queue, so flooding it is the abuse.
  report_create: { limit: 20, windowSeconds: 3600 },
  // Bookings notify a business (and can create a payment intent).
  booking_create: { limit: 15, windowSeconds: 3600 },
  // Sharing a pet's record notifies a business. 20/hour is far above an owner choosing and adjusting what to share.
  // Only the share is limited: revoking and denying never are.
  care_share: { limit: 20, windowSeconds: 3600 },
  // Taps. Legitimately fast and bursty — a scroll-and-paw session must never trip.
  paw_toggle: { limit: 120, windowSeconds: 60 },
  follow_toggle: { limit: 60, windowSeconds: 300 },

  // #6 (night-run S6) — sensitive routes that had no throttle. All generous: a real user/vet
  // never trips them; they exist to cap abuse (token probing, notification spam, storage/cost
  // flooding, payment attempts). The public-emergency buckets key by IP (no auth there).
  emergency_public_read: { limit: 60, windowSeconds: 300 }, // per sender: caps blind token probing
  // Finder messages from the public tag (always keyed on the sender, never on a session). The per-pet limits
  // live in the database (0146); these three limit one sender.
  emergency_relay: { limit: 3, windowSeconds: 600 }, // short window
  emergency_relay_daily: { limit: 10, windowSeconds: 86400 }, // daily cap
  emergency_relay_urgent: { limit: 1, windowSeconds: 86400 }, // one urgent push per sender per tag per day
  upload_create: { limit: 30, windowSeconds: 300 }, // caps storage/cost flooding
  checkout_create: { limit: 15, windowSeconds: 3600 }, // mirrors booking_create
  dm_message_create: { limit: 60, windowSeconds: 60 }, // fast enough for a real back-and-forth
  // Pet-handle availability + suggestions (debounced typeahead). A READ, limited only to stop
  // handle enumeration/scraping; 90/min is far above a person typing (~1 check per 400 ms pause).
  handle_check: { limit: 90, windowSeconds: 60 },
  // Pet invite codes (0143). Redeeming is a guess at a secret: 10 tries per 10 minutes is plenty for a typo and
  // useless for guessing a 12-character code. Creating is capped too (and at 5 live codes per pet).
  invite_redeem: { limit: 10, windowSeconds: 600 },
  invite_create: { limit: 20, windowSeconds: 3600 },
  // Pack-streak invites notify another owner; 10/hour is far above a person starting streaks with friends.
  pack_request: { limit: 10, windowSeconds: 3600 },
  // Changing the stored time zone moves the owner's calendar day (daily moments). 3 a day covers a trip with a
  // connection; more is zone hopping to open extra daily slots. The same zone again is not counted.
  timezone_change: { limit: 3, windowSeconds: 86400 },
  // Email confirmation codes (0197): sending emails costs and can annoy an inbox; guessing a 6-digit code is also
  // capped in the database (5 wrong guesses burn a code).
  email_verify_send: { limit: 5, windowSeconds: 3600 },
  email_verify_confirm: { limit: 10, windowSeconds: 600 },
  // People/pet/provider search is a typeahead (debounced) READ that can be scripted to enumerate accounts;
  // 180/min is well above real typing and still stops bulk scraping.
  search_query: { limit: 180, windowSeconds: 60 },
  // Business-panel address lookup (POST /api/geocode). Called once per address a vet enters; 40 per 10 minutes is
  // far above real use and keeps the shared free map service (Nominatim) from being scripted through us.
  geocode: { limit: 40, windowSeconds: 600 },
  // Vet invite links (0148). The owner creates them (also at most 5 open per owner); opening and accepting one is
  // capped per account, or per sender when signed out.
  // Clinic-to-owner invitations (0215). Opening and declining need no account and are counted per sender; typed
  // codes go through both `open` and `accept`, so guessing one is hopeless.
  clinic_invite_send: { limit: 60, windowSeconds: 3600 },
  clinic_invite_open: { limit: 10, windowSeconds: 600 },
  clinic_invite_accept: { limit: 10, windowSeconds: 600 },
  clinic_invite_confirm: { limit: 5, windowSeconds: 600 },
  clinic_invite_decline: { limit: 5, windowSeconds: 600 },
  // A clinic asking a family it already knows to link a pet (0222). The request rings somebody else's bell, so the
  // ceiling is low enough that a panel cannot be used to ring a hundred of them.
  clinic_link_request: { limit: 30, windowSeconds: 3600 },
  clinic_link_decide: { limit: 30, windowSeconds: 600 },
  vet_invite_create: { limit: 20, windowSeconds: 3600 },
  vet_invite_open: { limit: 30, windowSeconds: 600 },
  vet_invite_accept: { limit: 10, windowSeconds: 600 },
  // Record links (0153). The owner creates them (also at most 10 in use per owner; removing one is never limited).
  // Opening, opening a file and adding a note need no account and are counted per sender; each link also takes at most
  // 10 notes in 24 hours.
  record_link_create: { limit: 20, windowSeconds: 3600 },
  record_link_open: { limit: 30, windowSeconds: 600 },
  record_link_file: { limit: 60, windowSeconds: 600 },
  record_link_note: { limit: 5, windowSeconds: 600 },
  record_link_note_edit: { limit: 20, windowSeconds: 600 },
  record_link_add: { limit: 20, windowSeconds: 600 },
  record_link_upload: { limit: 10, windowSeconds: 3600 },
  // Reading a clinic's uploaded export (0212). Each one parses a file in a worker thread and writes thousands of rows, so
  // it is the most expensive thing a business can ask for. A clinic switching systems brings a folder of files at once,
  // and they are read one after another; this is what stops one account from feeding us files for ever.
  clinic_import_create: { limit: 60, windowSeconds: 3600 },
  // Invitations to a vet on PawPi (0154) notify a business team: created at this rate and at most 20 unanswered per
  // owner. Withdrawing one is never limited.
  share_offer_create: { limit: 20, windowSeconds: 3600 },
  // Behaviour patterns (0194): the app reports which Quick add items were kept. A person saves far fewer batches than this;
  // the limit only stops the anonymous counters from being pumped.
  behaviour_report: { limit: 60, windowSeconds: 600 },
  // Smart Entry (flag SMART_ENTRY_ENABLED). Each parse is a paid model call: a person logging by sentence stays far below
  // these; the daily bucket caps the cost of one account.
  smart_entry_parse: { limit: 20, windowSeconds: 600 },
  smart_entry_parse_daily: { limit: 80, windowSeconds: 86400 },
  smart_entry_parse_monthly: { limit: 400, windowSeconds: 30 * 86400 },
  smart_entry_parse_all_daily: { limit: 6000, windowSeconds: 86400 },
  // Shared allowance of the PET OWNER, whoever in the family makes the call (utils/aiPayer.js): ~1.5x one person, so a
  // real family never meets it and invited extra accounts add nothing. Same for each paid family below.
  smart_entry_parse_owner_daily: { limit: 120, windowSeconds: 86400 },
  smart_entry_parse_owner_monthly: { limit: 600, windowSeconds: 30 * 86400 },
  // Voice transcription through Deepgram or ElevenLabs (dormant: also needs a provider key). Paid per minute of audio.
  smart_entry_transcribe: { limit: 10, windowSeconds: 600 },
  smart_entry_transcribe_daily: { limit: 40, windowSeconds: 86400 },
  // A month of takes per person (~5 a day), and ONE shared bucket for everyone (subject "smart-entry:all") so a launch day
  // or an abuser cannot spend the provider credits: at 60 s a take, 3,000 takes is at most 50 hours of audio a day.
  smart_entry_transcribe_monthly: { limit: 150, windowSeconds: 30 * 86400 },
  smart_entry_transcribe_all_daily: { limit: 3000, windowSeconds: 86400 },
  smart_entry_transcribe_owner_daily: { limit: 60, windowSeconds: 86400 },
  smart_entry_transcribe_owner_monthly: { limit: 225, windowSeconds: 30 * 86400 },
  // Live voice (/stream) draws on the four transcribe buckets above; this only bounds the length reports that follow it.
  smart_entry_stream_usage: { limit: 20, windowSeconds: 600 },
  // Quick add follow-up questions read aloud (only with SMART_ENTRY_TTS_PROVIDER set). Paid per character; a question is
  // ~60 characters and at most 240, so the monthly bucket caps one account at ~240K characters, and the shared bucket
  // (subject "smart-entry:speak") caps everyone at ~2.4M characters a day (~$36 with AssemblyAI) on a bad day.
  // The conversation says each line in two parts (the first sentence plays while the rest is made, Dec 2026), so a
  // 10-turn conversation is ~21 lines. A line costs ~US$0.002 (AssemblyAI TTS, from the startup credit).
  smart_entry_speak: { limit: 60, windowSeconds: 600 },
  smart_entry_speak_daily: { limit: 240, windowSeconds: 86400 },
  smart_entry_speak_monthly: { limit: 2000, windowSeconds: 30 * 86400 },
  smart_entry_speak_all_daily: { limit: 20000, windowSeconds: 86400 },
  smart_entry_speak_owner_daily: { limit: 360, windowSeconds: 86400 },
  smart_entry_speak_owner_monthly: { limit: 3000, windowSeconds: 30 * 86400 },
  // A spoken or typed answer to one follow-up question that the app could not read by itself ("el martes y el jueves"
  // it reads alone; "the day before my birthday" needs the model). Tiny model calls, capped like a parse.
  smart_entry_answer: { limit: 30, windowSeconds: 600 },
  smart_entry_answer_daily: { limit: 120, windowSeconds: 86400 },
  smart_entry_answer_all_daily: { limit: 8000, windowSeconds: 86400 },
  smart_entry_answer_owner_daily: { limit: 180, windowSeconds: 86400 },
  // The Voice tab's conversation (smart-entry/converse): one Sonnet call per turn, about 8 turns a conversation. A person
  // talking every day stays far below these; the shared bucket bounds everyone together on a bad day.
  smart_entry_converse: { limit: 40, windowSeconds: 600 },
  smart_entry_converse_daily: { limit: 120, windowSeconds: 86400 },
  smart_entry_converse_all_daily: { limit: 10000, windowSeconds: 86400 },
  smart_entry_converse_owner_daily: { limit: 180, windowSeconds: 86400 },
  // Onboarding by voice (smart-entry/pet-profile): one small Haiku call per spoken answer while setting up a pet.
  smart_entry_profile: { limit: 20, windowSeconds: 600 },
  smart_entry_profile_daily: { limit: 60, windowSeconds: 86400 },
  smart_entry_profile_all_daily: { limit: 5000, windowSeconds: 86400 },
  smart_entry_profile_owner_daily: { limit: 90, windowSeconds: 86400 },
  // Reading a stored pet document (photo or PDF, up to 32 MB) with the vision model: a paid call each. An owner scanning a
  // stack of vaccination cards stays far below these; the shared daily bucket (subject "document-extract:all") caps total
  // spend on a launch day or under abuse.
  document_extract: { limit: 10, windowSeconds: 600 },
  document_extract_daily: { limit: 40, windowSeconds: 86400 },
  document_extract_all_daily: { limit: 1500, windowSeconds: 86400 },
  document_extract_owner_daily: { limit: 60, windowSeconds: 86400 },
  // Mail arriving at a forwarding address (0221), capped TWICE on purpose.
  //
  // Per PET, hourly: a clinic forwarding a new owner's whole history sends a stack at once, and that is the point of
  // the feature — but one dog's address must not be able to spend everybody else's allowance. 60 messages an hour is
  // far more than any real import and still bounds what a single leaked address can cost us.
  inbound_email: { limit: 60, windowSeconds: 3600 },
  // And globally, daily: the per-pet cap alone is no cost ceiling, because an attacker with one address simply waits,
  // and an attacker with several uses several. This one is the ceiling on the whole feature (fetching and storing
  // files from strangers), sharded over rows like every other `_all_daily` bucket so it is not a hot lock.
  inbound_email_all_daily: { limit: 2000, windowSeconds: 86400 },
  // Telling a sender their address expired (0224) sends mail to a stranger, so it is capped per address: a clinic
  // that re-sends the same stack gets told once, not once per message, and nobody can use it as a relay.
  inbound_expired_notice: { limit: 3, windowSeconds: 86400 },
  // Asking for a NEW forwarding address revokes the old one, so a tight cap keeps a stuck client from churning
  // through addresses a clinic has already been given.
  inbox_address_rotate: { limit: 5, windowSeconds: 3600 },
  // Password reset (signed out, so per sender address). Requesting a link sends an email: 10/hour stops mail-bombing
  // a list of addresses (each account is also capped in the database). Checking and submitting a link are guesses at a
  // 256-bit token, so these only stop scripted floods; a person never comes close.
  password_reset_request: { limit: 10, windowSeconds: 3600 },
  password_reset_check: { limit: 30, windowSeconds: 600 },
  password_reset_submit: { limit: 20, windowSeconds: 600 },
  // PawPi Sites AI editor: each request is a paid model call, per account. An owner editing their site by chat stays
  // far below these; the daily bucket caps the cost of one account.
  site_assistant: { limit: 20, windowSeconds: 600 },
  site_assistant_daily: { limit: 60, windowSeconds: 86400 },
  // One shared daily bucket for the website AI editor (subject "site-assistant:all"): 500 edits a day on Claude Haiku 5.5
  // (~3k tokens in, ~1k out ≈ $0.001 each) is at most about $0.50 a day, whatever happens.
  site_assistant_all_daily: { limit: 500, windowSeconds: 86400 },
  // Business onboarding (website or spoken description → a proposed profile). Each request is a paid model call (and, for
  // a website, an outbound fetch), per account; one shared daily bucket (subject "business-import:all") caps total spend:
  // 500 reads a day at about $0.003 each (Claude Haiku) is at most about $1.50 a day, whatever happens.
  business_import: { limit: 10, windowSeconds: 600 },
  business_import_daily: { limit: 30, windowSeconds: 86400 },
  business_import_all_daily: { limit: 500, windowSeconds: 86400 },
  // Business onboarding voice takes (paid per minute of audio), same shape as Quick add's.
  business_transcribe: { limit: 15, windowSeconds: 600 },
  business_transcribe_daily: { limit: 60, windowSeconds: 86400 },
  business_transcribe_all_daily: { limit: 1000, windowSeconds: 86400 },
  // Panel voice actions ("Do it by voice"): one cheap Haiku call each (< $0.001), so the shared bucket caps the whole
  // feature at about $1.50 a day even if every business used it all day.
  panel_voice: { limit: 20, windowSeconds: 600 },
  panel_voice_daily: { limit: 80, windowSeconds: 86400 },
  panel_voice_all_daily: { limit: 1500, windowSeconds: 86400 },
  panel_speak: { limit: 40, windowSeconds: 600 },
  panel_speak_daily: { limit: 160, windowSeconds: 86400 },
  panel_speak_all_daily: { limit: 3000, windowSeconds: 86400 },
  // Purging a finished call (smart-entry/voice-agent/end → purgeAgentCall): one DELETE, no AI spend, but still a call
  // to Cartesia's API per hang-up, roughly bounded to one per session minted below.
  voice_agent_end: { limit: 6, windowSeconds: 600 },
  voice_agent_end_all_daily: { limit: 150, windowSeconds: 86400 },
  voice_agent_end_daily: { limit: 20, windowSeconds: 86400 },
  // A live call on Cartesia's managed agent (smart-entry/voice-agent/session): $0.03 a minute against the grant's $300
  // a month, which is about 333 minutes — roughly 110 calls a day at three minutes each. The shared bucket is set just
  // under that, so the feature cannot spend past the grant even on its worst day. A token is not proof of a call, but it
  // is the only thing countable here.
  voice_agent_session: { limit: 4, windowSeconds: 600 },
  voice_agent_session_daily: { limit: 15, windowSeconds: 86400 },
  voice_agent_session_all_daily: { limit: 120, windowSeconds: 86400 },
  // Recorded vet visits (utils/visitSummaries.js). visit_record = a live session (AssemblyAI Realtime + Veterinary Mode,
  // about $0.45 / hour, capped at 1 hour each); a dropped line reconnects, so a visit can take a few. visit_summary = one
  // Claude summary (under $0.10). The shared buckets cap the whole feature at roughly $100 a day, whatever happens.
  visit_record: { limit: 20, windowSeconds: 600 },
  visit_record_daily: { limit: 120, windowSeconds: 86400 },
  visit_record_all_daily: { limit: 3000, windowSeconds: 86400 },
  visit_summary: { limit: 15, windowSeconds: 600 },
  visit_summary_daily: { limit: 80, windowSeconds: 86400 },
  visit_summary_all_daily: { limit: 1000, windowSeconds: 86400 },
  // Emailing a visit summary to the owner: per account, so a business cannot turn it into a mass mailer.
  visit_email: { limit: 20, windowSeconds: 600 },
  visit_email_daily: { limit: 120, windowSeconds: 86400 },
  // Reviews, adoption applications and forum posts had no throttle at all — a scripted account could flood a
  // provider with fake reviews, a shelter with fake applications, or the forum with spam. Generous: a real
  // person never trips these.
  review_create: { limit: 10, windowSeconds: 3600 },
  adoption_application_create: { limit: 10, windowSeconds: 3600 },
  forum_thread_create: { limit: 20, windowSeconds: 3600 },
  forum_comment_create: { limit: 60, windowSeconds: 3600 },
};

/**
 * SHARED BUCKETS ARE SPREAD OVER SEVERAL ROWS.
 *
 * A bucket named `*_all_daily` is one cap for everyone (subject "smart-entry:all" and the like). Counting it in ONE row
 * makes that row the hottest lock in the database: the increment runs in the caller's request transaction, so the row
 * stays locked until that transaction commits (at least one more round trip to the database region), and every other
 * person's request for the same feature waits in line. On a launch day that line holds pooled connections and slows the
 * whole app, not just the feature.
 *
 * So the shared count lives in SHARED_BUCKET_SHARDS rows ("<subject>#0" … "#15"), each with an even share of the limit,
 * and a request counts in one of them at random. Concurrent requests rarely meet on one row. The cap stays a cap: the
 * total can never exceed shards × ceil(limit / shards), a few above `limit`, and because shards fill unevenly the first
 * refusals can start a little before the total reaches `limit`. Both are fine for a cost ceiling.
 */
export const SHARED_BUCKET_SHARDS = 16;

/** Which row and limit one hit counts in. Exported for tests; `random` is injectable. */
export function counterTarget(bucket, subject, config, random = Math.random) {
  if (!bucket.endsWith('_all_daily')) return { subject, limit: config.limit };
  const shard = Math.min(SHARED_BUCKET_SHARDS - 1, Math.floor(random() * SHARED_BUCKET_SHARDS));
  return { subject: `${subject}#${shard}`, limit: Math.ceil(config.limit / SHARED_BUCKET_SHARDS) };
}

const RATE_LIMITED_CODE = 'rate_limited';

// Copy is returned in BOTH languages on every 429, so the client always has the
// right string even when we cannot tell which language the caller wants. `error` is
// the field the mobile client surfaces (it throws `new Error(err.error)`), so that
// one is resolved server-side — best effort, see pickLocale.
const MESSAGES = {
  en: "You're doing that a bit too fast. Take a short break and try again.",
  es: 'Estás haciendo eso demasiado rápido. Esperá un momento y volvé a intentar.',
};

/**
 * Which language to put in `error`. The mobile client sends no locale header, so
 * this reads Accept-Language (React Native does forward the device's): English
 * only when it prefers English over Spanish, otherwise Spanish. The caller can
 * also pass an explicit locale — the 429 path uses the caller's stored
 * `preferred_locale` when it has one, which is authoritative.
 */
export function pickLocale(request, preferred) {
  if (preferred === 'es' || preferred === 'en') return preferred;
  return preferredByHeader(request?.headers?.get?.('accept-language') || '');
}

// Of English and Spanish (any region), the one the header weighs higher; the earlier one on a tie.
function preferredByHeader(header) {
  let best = { language: 'es', weight: 0 };
  for (const entry of header.split(',')) {
    const [tag, ...params] = entry.split(';').map((part) => part.trim().toLowerCase());
    const language = tag.split('-')[0];
    if (language !== 'en' && language !== 'es') continue;
    const q = params.find((param) => param.startsWith('q='));
    const weight = q ? Number(q.slice(2)) : 1;
    if (weight > best.weight) best = { language, weight };
  }
  return best.language;
}

/**
 * The caller's stored language, or null. Only ever called on the (rare) 429 path,
 * so the extra query costs nothing in the normal case. Own-row read — the caller is
 * the owner — and best-effort: a missing column or row just means Accept-Language.
 */
async function storedLocale(userId) {
  if (userId == null) return null;
  try {
    return await withSavepoint(async () => {
      const rows = await sql`
        SELECT preferred_locale FROM user_profiles WHERE id = ${userId} LIMIT 1
      `;
      return rows?.[0]?.preferred_locale ?? null;
    });
  } catch {
    return null;
  }
}

/**
 * WHO is being limited: the account when there is one, otherwise the sender's address (utils/senderAddress.js,
 * hashed). The two prefixes keep the spaces apart. Returns null when neither is knowable, which means "don't
 * limit" — we will not lump every anonymous caller into one shared bucket. Callers behind one shared address
 * (a home or office network) share an anonymous bucket.
 */
export function rateLimitSubject({ userId, request }) {
  if (userId != null) return `u:${userId}`;
  return anonymousSender(request);
}

/** The 429 body + headers. Exported so tests can assert the shape in one place. */
/**
 * True for the buckets of a paid feature: every bucket of a family that has a shared `<family>_all_daily` spend cap
 * (`smart_entry_transcribe`, `_daily`, `_monthly`, `_all_daily`). Those fail closed (see enforceRateLimit).
 */
export function failsClosed(bucket) {
  const family = String(bucket).replace(/_(all_daily|owner_daily|owner_monthly|daily|monthly)$/, '');
  return Object.prototype.hasOwnProperty.call(RATE_LIMITS, `${family}_all_daily`);
}

export function rateLimitResponse({ retryAfterSeconds, locale }) {
  const lang = locale === 'en' ? 'en' : 'es';
  return Response.json(
    {
      error: MESSAGES[lang],
      code: RATE_LIMITED_CODE,
      message_en: MESSAGES.en,
      message_es: MESSAGES.es,
      retry_after_seconds: retryAfterSeconds,
    },
    {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSeconds) },
    },
  );
}

/**
 * Count one attempt against `bucket` for this caller.
 *
 * Returns null when the write may proceed (allowed, unknown subject, or ANY
 * failure), or a ready-to-return 429 Response when the caller is over the limit.
 *
 * `userId` is the caller's user_profiles.id. Pass it when the handler has already
 * resolved it; otherwise the transaction's identity GUC is used, so a handler that
 * has not resolved its user yet still gets per-user limiting for free.
 *
 * `subject` replaces that choice altogether (no identity read): for public routes that
 * must key on the sender's address even when a session is present.
 *
 * `soft`: the caller only uses "over or not" and still serves the request, so reaching
 * the limit is not logged as a 429.
 */
export async function enforceRateLimit(
  bucket,
  request,
  { userId = null, subject: fixedSubject = null, soft = false } = {},
) {
  const config = RATE_LIMITS[bucket];
  if (!config) {
    console.error(`[rateLimit] unknown bucket "${bucket}" — not limiting`);
    return null;
  }

  // No request transaction means no shared store to count in and no identity GUC to
  // key on — withRequestContext only skips the transaction when there is no real
  // pool (a route unit test with a mocked `sql`, or an unset DATABASE_URL). Bail out
  // BEFORE issuing any query: a mocked `sql` would otherwise consume a queued result
  // and shift every subsequent assertion in the handler's own test. In production a
  // transaction is always active, so this branch never fires there.
  if (!inRequestTransaction()) return null;

  let subject;
  let result;
  try {
    // One savepoint around BOTH the identity read and the counter call, so neither
    // can abort the request transaction.
    result = await withSavepoint(async () => {
      let id = userId;
      if (id == null && !fixedSubject) {
        const rows = await sql`SELECT current_app_user_id() AS id`;
        id = rows?.[0]?.id ?? null;
      }
      subject = fixedSubject ?? rateLimitSubject({ userId: id, request });
      if (!subject) return { skip: true, id };
      const target = counterTarget(bucket, subject, config);

      const rows = await sql`
        SELECT allowed, hits, retry_after_seconds
        FROM app_rate_limit_hit(
          ${bucket}, ${target.subject}, ${config.windowSeconds}, ${target.limit}
        )
      `;
      return { row: rows?.[0] ?? null, id };
    });
  } catch (error) {
    // A paid call (AI, voice, document reading) fails CLOSED: if its spend cannot be counted, it does not happen, so a
    // database under strain (or someone straining it on purpose) can never switch the cost caps off. The caller gets the
    // ordinary "try again shortly" 429 the apps already show in both languages.
    if (failsClosed(bucket)) {
      console.error(`[rateLimit] "${bucket}" check failed — refusing the paid call:`, error?.message || error);
      return rateLimitResponse({ retryAfterSeconds: 60, locale: pickLocale(request, null) });
    }
    // Everything else fails open: a transient DB problem must never block a legitimate write.
    console.error(`[rateLimit] "${bucket}" check failed — allowing the write:`, error?.message || error);
    return null;
  }

  if (!result || result.skip || !result.row || result.row.allowed !== false) return null;

  const retryAfterSeconds = Number(result.row.retry_after_seconds) || config.windowSeconds;
  if (!soft) {
    console.warn(
      `[rateLimit] 429 ${bucket} for ${subject} (${result.row.hits} > ${config.limit} per ${config.windowSeconds}s)`,
    );
  }
  const locale = pickLocale(request, await storedLocale(result.id));
  return rateLimitResponse({ retryAfterSeconds, locale });
}

/**
 * Wrap a WRITE handler so it is rate limited. Compose INSIDE withRequestContext —
 * the limiter needs the request transaction (for the savepoint) and its identity
 * GUC, both of which that wrapper establishes:
 *
 *   const wrappedPOST = withRequestContext(withRateLimit('post_create', POST));
 *
 * Never wrap a GET.
 */
export function withRateLimit(bucket, handler) {
  return async (request, ctx) => {
    const limited = await enforceRateLimit(bucket, request);
    if (limited) return limited;
    return handler(request, ctx);
  };
}
