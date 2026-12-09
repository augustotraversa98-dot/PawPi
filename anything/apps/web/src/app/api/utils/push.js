import { Expo } from "expo-server-sdk";
import sql from "@/app/api/utils/sql";
import {
  CHANNEL_CLASS,
  channelClassForType,
  businessCategoryForType,
} from "@/app/api/utils/notificationCategories";
import { isNotifV2Enabled, softV2 } from "@/app/api/utils/notifV2";

// BN2 PR1 — the server→phone REMOTE PUSH layer (expo-server-sdk).
//
// PawPi has only ever scheduled LOCAL reminders on-device; server events wrote the
// in-app bell (app_notify) but never rang the phone. This module adds the send side:
//   • sendPush(recipient, {title, body, data}) — resolve the recipient's Expo push
//     tokens (DEFINER reader, 0109) and send. NEVER throws; log-and-no-ops when there
//     are no tokens or the Expo client errors. iOS delivery stays dark until APNs
//     credentials are configured in EAS/Apple (see docs/night-run-log.md) — the send
//     itself still succeeds from our side; only Apple-side delivery is gated.
//   • pushForNotification({recipient, type, subjectRef, body}) — the POST-app_notify
//     hook: consult the channel catalog + the recipient's notification_prefs and push
//     per the BN2 rule (IN_APP_ONLY→never; PUSH→unless disabled; OPTIONAL_PUSH→only if
//     enabled). Wired from safeNotify() so every emitted bell row is considered.
//
// DEGRADE-CLEAN CONTRACT: this is a best-effort side-channel. A missing 0109 table/fn
// (unmigrated prod), an absent token, or an Expo outage must NEVER fail the underlying
// action or the bell insert. Every path is wrapped and returns quietly.

// One shared Expo client. The access token is OPTIONAL for Expo's push service; when
// EXPO_ACCESS_TOKEN is unset (the current state — no push creds yet) the client still
// constructs and sends, and delivery simply depends on the per-platform credentials
// configured at Expo/Apple. So an unset token is NOT an error here.
let expoClient = null;
function getExpo() {
  if (!expoClient) {
    expoClient = new Expo(
      process.env.EXPO_ACCESS_TOKEN
        ? { accessToken: process.env.EXPO_ACCESS_TOKEN }
        : {},
    );
  }
  return expoClient;
}

/** The shared Expo client (also used by the receipts job). */
export function getExpoClient() {
  return getExpo();
}

// Test seam: reset the memoized client (env changes between cases).
export function __resetExpoClientForTests() {
  expoClient = null;
}

// Resolve a recipient's valid Expo push tokens via the DEFINER reader (0109). The
// send hook runs in the ACTOR's request identity, which can't read the recipient's
// own-row device_push_tokens — the DEFINER function bypasses that. Degrades to [] if
// the table/function is absent (unmigrated).
export async function resolveRecipientTokens(recipient) {
  if (recipient == null) return [];
  let rows;
  try {
    rows = await sql`
      SELECT token, platform FROM app_recipient_push_tokens(${recipient})
    `;
  } catch (e) {
    // 42P01 undefined_table / 42883 undefined_function → feature not migrated yet.
    if (e?.code === "42P01" || e?.code === "42883") return [];
    throw e;
  }
  return (rows ?? [])
    .map((r) => r.token)
    .filter((t) => Expo.isExpoPushToken(t));
}

// ── Notifications v2 (flag NOTIF_V2_ENABLED; docs/notifications-v2-design.md) ─────────────────────────────
// Same contract as the legacy path (never throws, no tokens = no-op) plus:
//   • tokens come from app_recipient_valid_push_tokens, which SKIPS tokens Expo reported as dead (0131);
//   • each send is recorded in notification_send_log, and an optional per-user daily cap is enforced
//     atomically by app_reserve_notification_send (`opts.cap`; null = log only);
//   • Expo tickets are stored (push_tickets) so the receipts job can prune dead tokens; a ticket that already
//     says DeviceNotRegistered marks the token invalid immediately.
// Every v2 query goes through softV2 (savepoint + try/catch): with the migration not applied it returns the
// fallback and we degrade to the legacy token reader, i.e. today's behaviour.
async function resolveValidTokens(recipient) {
  const rows = await softV2(
    () => sql`SELECT token, platform FROM app_recipient_valid_push_tokens(${recipient})`,
    null,
  );
  if (rows === null) return null; // v2 schema unavailable -> caller falls back to the legacy reader
  return (rows ?? []).map((r) => r.token).filter((t) => Expo.isExpoPushToken(t));
}

// The Expo message for one device. subtitle / priority / interruptionLevel are only set when the caller asks for
// them (today: the emergency finder push), so every other push is unchanged.
function buildMessage(to, { title, body, data, subtitle, priority, interruptionLevel } = {}) {
  return {
    to,
    title: title ?? "PawPi",
    body: body ?? "",
    data: data ?? {},
    sound: "default",
    ...(subtitle ? { subtitle } : {}),
    ...(priority ? { priority } : {}),
    ...(interruptionLevel ? { interruptionLevel } : {}),
  };
}

async function sendPushV2(recipient, content = {}, opts = {}) {
  let tokens = await resolveValidTokens(recipient);
  const v2Schema = tokens !== null;
  if (!v2Schema) tokens = await resolveRecipientTokens(recipient); // legacy reader (fail soft)
  if (tokens.length === 0) {
    console.log(`[sendPush] no push tokens for recipient ${recipient} — no-op`);
    return { sent: 0, skipped: "no-tokens" };
  }

  // Reserve a send slot only now that we know something will really be attempted.
  if (v2Schema && opts.type) {
    const reserved = await softV2(async () => {
      const rows = await sql`
        SELECT app_reserve_notification_send(
          ${recipient}, ${opts.type}, ${opts.category ?? null}, 'push', ${opts.subjectRef ?? null}, ${opts.cap ?? null}
        ) AS ok
      `;
      return rows?.[0]?.ok === true;
    }, true); // schema/DB trouble while reserving: fail OPEN (send), exactly like v1
    if (!reserved) return { sent: 0, skipped: "cap" };
  }

  const messages = tokens.map((to) => buildMessage(to, content));
  const expo = getExpo();
  const chunks = expo.chunkPushNotifications(messages);
  let sent = 0;
  for (const chunk of chunks) {
    try {
      const tickets = await expo.sendPushNotificationsAsync(chunk);
      sent += chunk.length;
      if (v2Schema && Array.isArray(tickets)) {
        await processTickets(recipient, chunk, tickets);
      }
    } catch (err) {
      console.error("[sendPush] chunk send failed (non-fatal):", err?.message);
    }
  }
  return { sent };
}

// Tickets are aligned 1:1 with the messages of the chunk. ok -> remember the id for the receipts job;
// error DeviceNotRegistered -> the token is dead, stop sending to it right away.
async function processTickets(recipient, chunk, tickets) {
  for (let i = 0; i < chunk.length; i++) {
    const ticket = tickets[i];
    const token = chunk[i]?.to;
    if (!ticket || !token) continue;
    if (ticket.status === "ok" && ticket.id) {
      await softV2(
        () => sql`SELECT app_record_push_ticket(${recipient}, ${token}, ${ticket.id})`,
        null,
      );
    } else if (ticket.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
      await softV2(() => sql`SELECT app_mark_push_token_invalid(${token})`, null);
    }
  }
}

/**
 * Send an Expo push to every registered device of `recipient`. Never throws.
 * `content`: {title, body, data, subtitle?, priority?, interruptionLevel?}.
 * `opts` ({type, category, subjectRef, cap}) only matters when NOTIF_V2_ENABLED is on.
 * @returns {Promise<{sent:number, skipped?:string}>}
 */
export async function sendPush(recipient, content = {}, opts = {}) {
  try {
    if (isNotifV2Enabled()) {
      return await sendPushV2(recipient, content, opts);
    }
    const tokens = await resolveRecipientTokens(recipient);
    if (tokens.length === 0) {
      // No device token (or unmigrated) — nothing to deliver. This is the normal
      // state until users register tokens; log at debug volume, never error.
      console.log(`[sendPush] no push tokens for recipient ${recipient} — no-op`);
      return { sent: 0, skipped: "no-tokens" };
    }
    const messages = tokens.map((to) => buildMessage(to, content));
    const expo = getExpo();
    const chunks = expo.chunkPushNotifications(messages);
    let sent = 0;
    for (const chunk of chunks) {
      try {
        await expo.sendPushNotificationsAsync(chunk);
        sent += chunk.length;
      } catch (err) {
        // A single failed chunk (e.g. APNs unconfigured) must not abort the rest.
        console.error("[sendPush] chunk send failed (non-fatal):", err?.message);
      }
    }
    return { sent };
  } catch (e) {
    console.error("[sendPush] non-fatal:", e?.message);
    return { sent: 0, skipped: "error" };
  }
}

/**
 * Decide whether a notification of `channelClass` should push, given the recipient's
 * stored pref (true/false/undefined-for-absent). Pure — unit-tested directly.
 */
export function decidePush(channelClass, prefEnabled) {
  if (channelClass === CHANNEL_CLASS.IN_APP_ONLY) return false;
  if (channelClass === CHANNEL_CLASS.OPTIONAL_PUSH) return prefEnabled === true;
  // PUSH: absent (undefined) or true → push; only an explicit false suppresses.
  return prefEnabled !== false;
}

/**
 * The post-app_notify hook. Called by safeNotify AFTER a bell row was created
 * (i.e. app_notify returned a non-null id — a self/disabled-category notify never
 * reaches here). Consults the catalog + the recipient's prefs and pushes per rule.
 * Never throws.
 */
export async function pushForNotification({ recipient, actor, type, subjectRef, body }) {
  try {
    const channelClass = channelClassForType(type);
    if (channelClass === CHANNEL_CLASS.IN_APP_ONLY) return { pushed: false };

    // Both PUSH and OPTIONAL_PUSH consult the recipient's per-category pref (via the
    // DEFINER reader — the recipient's own-row prefs are invisible to the actor). decidePush
    // applies the rule: PUSH pushes unless explicitly off (absent = on); OPTIONAL_PUSH pushes
    // only when explicitly on (absent = off). (For the DB-gated `walk_requests` category a
    // disabled pref already dropped the bell upstream, so we only reach here when it's on.)
    const category = businessCategoryForType(type);
    let prefEnabled;
    if (category) {
      try {
        const rows = await sql`
          SELECT app_notification_pref_enabled(${recipient}, ${category}) AS enabled
        `;
        prefEnabled = rows?.[0]?.enabled ?? undefined;
      } catch (e) {
        if (e?.code !== "42P01" && e?.code !== "42883") throw e;
        prefEnabled = undefined; // unmigrated → treat as absent (catalog default)
      }
    }
    if (!decidePush(channelClass, prefEnabled)) return { pushed: false };

    const locale = await resolveRecipientLocale(recipient);
    const { title, message } = renderPushContent(type, body, locale);
    const result = await sendPush(
      recipient,
      {
        title,
        body: message,
        data: { type, subjectRef: subjectRef ?? null },
      },
      // v2 only (ignored while NOTIF_V2_ENABLED is off): log the send; business pushes are not capped.
      { type, category: category ?? null, subjectRef: subjectRef ?? null, cap: null },
    );
    return { pushed: (result?.sent ?? 0) > 0, ...result };
  } catch (e) {
    console.error("[pushForNotification] non-fatal:", e?.message);
    return { pushed: false, skipped: "error" };
  }
}

// Resolve the recipient's language for the push copy (0107 preferred_locale via the
// 0109 DEFINER reader). 'en' | 'es' | null; null → es-AR fallback (app-wide default).
export async function resolveRecipientLocale(recipient) {
  try {
    const rows = await sql`SELECT app_recipient_locale(${recipient}) AS locale`;
    const loc = rows?.[0]?.locale;
    return loc === "en" ? "en" : "es";
  } catch {
    return "es";
  }
}

// ── Bilingual push copy (EN + ES) ────────────────────────────────────────────
// Push title/body are a server-rendered surface, so they honor the recipient's
// language. The in-app bell still renders its own richer localized string client-side
// from the JSON `body`; this is only the short phone-banner text. One template per
// pushable type; a generic fallback keeps an un-templated future type from crashing.
const PUSH_COPY = {
  walk_request_targeted: {
    en: { title: "New walk request", body: "A pet owner requested a walk." },
    es: { title: "Nueva solicitud de paseo", body: "Un dueño solicitó un paseo." },
  },
  walk_request_broadcast: {
    en: { title: "Walker needed nearby", body: "A pet owner is looking for a walker now." },
    es: { title: "Se busca paseador cerca", body: "Un dueño busca un paseador ahora." },
  },
  biz_booking: {
    en: { title: "New booking", body: "You have a new booking request." },
    es: { title: "Nueva reserva", body: "Tenés una nueva solicitud de reserva." },
  },
  biz_booking_change: {
    en: { title: "Booking changed", body: "A client cancelled or rescheduled a booking." },
    es: { title: "Reserva modificada", body: "Un cliente canceló o reprogramó una reserva." },
  },
  biz_order: {
    en: { title: "New order", body: "You received a new order." },
    es: { title: "Nuevo pedido", body: "Recibiste un nuevo pedido." },
  },
  biz_message: {
    en: { title: "New message", body: "A client sent you a message." },
    es: { title: "Nuevo mensaje", body: "Un cliente te envió un mensaje." },
  },
  biz_adoption_application: {
    en: { title: "New adoption application", body: "Someone applied to adopt." },
    es: { title: "Nueva solicitud de adopción", body: "Alguien solicitó una adopción." },
  },
  biz_review: {
    en: { title: "New review", body: "You received a new review." },
    es: { title: "Nueva reseña", body: "Recibiste una nueva reseña." },
  },
  biz_payout: {
    en: { title: "Payment received", body: "A payment was received." },
    es: { title: "Pago recibido", body: "Se recibió un pago." },
  },
  care_access_granted: {
    en: { title: "Record access given", body: "A client shared a dog's records with your team." },
    es: { title: "Te dieron acceso a una ficha", body: "Un cliente compartió la ficha de un perro con tu equipo." },
  },
  care_access_revoked: {
    en: { title: "Record access ended", body: "A client ended your team's access to a dog's records." },
    es: { title: "Terminó el acceso a una ficha", body: "Un cliente revocó el acceso de tu equipo a la ficha de un perro." },
  },
  care_share_offered: {
    en: { title: "A record to share with you", body: "A client invited your team to see a dog's vet record." },
    es: { title: "Quieren compartirte una ficha", body: "Un cliente invitó a tu equipo a ver la ficha de un perro." },
  },
  care_plan_answered: {
    en: { title: "Treatment answered", body: "A client answered a treatment your team sent." },
    es: { title: "Respondieron un tratamiento", body: "Un cliente respondió un tratamiento que mandó tu equipo." },
  },
};

// Types whose stored body is already a sentence in the recipient's language: the banner shows it, so it names the dog.
const BODY_IS_MESSAGE = new Set(["care_access_granted", "care_access_revoked", "care_share_offered", "care_plan_answered"]);

const GENERIC_COPY = {
  en: { title: "PawPi", body: "You have a new notification." },
  es: { title: "PawPi", body: "Tenés una nueva notificación." },
};

/**
 * Render short bilingual push banner copy for a notification type. Pure — the
 * templates are static so an absent/garbled body never breaks rendering; only the
 * BODY_IS_MESSAGE types show their `body` as the message.
 * @returns {{title:string, message:string}}
 */
export function renderPushContent(type, body, locale = "es") {
  const lang = locale === "en" ? "en" : "es";
  const copy = (PUSH_COPY[type] ?? GENERIC_COPY)[lang] ?? GENERIC_COPY[lang];
  return { title: copy.title, message: (BODY_IS_MESSAGE.has(type) && body) || copy.body };
}
