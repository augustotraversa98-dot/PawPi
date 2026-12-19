import sql from "@/app/api/utils/sql";
import { isNotifV2Enabled, softV2, dailyPushCap } from "@/app/api/utils/notifV2";
import { sendPush } from "@/app/api/utils/push";
import { ownerCategoryDefault } from "@/app/api/utils/ownerNotificationCategories";
import { isInQuietHours, normalizeQuietSettings } from "@/app/api/utils/quietHours";
import { REPORT_PRESET_COPY } from "@/app/api/utils/reportPresetCopy";

// Notifications v2 — the PET-OWNER push pipeline (docs/notifications-v2-design.md).
//
// PR 3b: the weekly digest and the win-back become a real phone push, but ONLY for owners who explicitly opted in
// (App Store guideline 4.5.4: promotional pushes need opt-in). PR 3c adds the transactional events, quiet hours
// and the daily cap to this same pipeline.
//
// Contract: NEVER throws; does nothing (and issues no query) unless NOTIF_V2_ENABLED is on. The in-app bell row is
// written by the caller BEFORE this runs — a suppressed push never loses the in-app notification.

// notification type -> { category (notification_prefs key), promotional }
//   PROMOTIONAL (PR 3b): opt-in, default OFF.   TRANSACTIONAL (PR 3c): default ON, the owner can switch a category off.
export const OWNER_PUSH_TYPES = {
  weekly_digest: { category: "weekly_digest_push", promotional: true },
  winback: { category: "winback_push", promotional: true },
  booking_confirmed: { category: "owner_bookings", promotional: false },
  booking_declined: { category: "owner_bookings", promotional: false },
  booking_cancelled: { category: "owner_bookings", promotional: false },
  booking_rescheduled: { category: "owner_bookings", promotional: false },
  booking_payment_expired: { category: "owner_bookings", promotional: false },
  booking_refunded: { category: "owner_bookings", promotional: false },
  adoption_approved: { category: "owner_adoption", promotional: false },
  adoption_declined: { category: "owner_adoption", promotional: false },
  walk_request_accepted: { category: "owner_walk_requests", promotional: false },
  lost_alert: { category: "owner_lost_alerts", promotional: false },
  // A DM from another owner (ticket 2.27). No in-app bell row — the Messages tab is
  // the record; this is just the phone ring.
  dm_message: { category: "owner_messages", promotional: false },
  // Family sharing (PR 4) — transactional, default ON, one category.
  pet_share_invite: { category: "owner_sharing", promotional: false },
  pet_share_accepted: { category: "owner_sharing", promotional: false },
  pet_share_declined: { category: "owner_sharing", promotional: false },
  pet_share_revoked: { category: "owner_sharing", promotional: false },
  pet_share_left: { category: "owner_sharing", promotional: false },
  pet_share_owner_deleted: { category: "owner_sharing", promotional: false },
  // A vet accepted the owner's invite link and asks to see the record: transactional, same category.
  care_access_requested: { category: "owner_sharing", promotional: false },
  // A business accepted or declined the owner's invitation to see the record.
  care_share_accepted: { category: "owner_sharing", promotional: false },
  care_share_declined: { category: "owner_sharing", promotional: false },
  // A vet sent a treatment reminder to review (0177): nothing reminds until the owner accepts it.
  care_plan_sent: { category: "owner_sharing", promotional: false },
  // A moderator answered a report the owner filed (0207): what was decided, and the moderator's comment.
  report_resolved: { category: "owner_reports", promotional: false },
  // A moderator removed the owner's own content (0207). Never says who reported it.
  content_removed: { category: "owner_reports", promotional: false },
  // A document they uploaded (or forwarded) was read and is waiting to be checked (0220): transactional.
  record_import_ready: { category: "owner_records", promotional: false },
  // Pack streaks (unit E7): a friend invited you, accepted your invite, or sent a boop. Transactional.
  pack_invite: { category: "owner_pack_streaks", promotional: false },
  pack_accepted: { category: "owner_pack_streaks", promotional: false },
  boop: { category: "owner_pack_streaks", promotional: false },
};

export function ownerPushTypeInfo(type) {
  return Object.prototype.hasOwnProperty.call(OWNER_PUSH_TYPES, type) ? OWNER_PUSH_TYPES[type] : null;
}

/**
 * Pure decision: may this owner notification ring the phone, given the stored preference
 * (true / false / undefined-for-absent)? Promotional categories need an explicit true; transactional ones ring
 * unless explicitly off.
 */
export function decideOwnerPush({ promotional }, prefEnabled) {
  if (prefEnabled === true) return true;
  if (prefEnabled === false) return false;
  return promotional ? false : true; // absent: promotional OFF, transactional ON
}

// Positive, plain, no guilt and no health claims. es-AR voseo.
const COPY = {
  weekly_digest: {
    en: (n) => ({ title: `${n}'s week 🐾`, body: "Your weekly recap is ready whenever you are." }),
    es: (n) => ({ title: `La semana de ${n} 🐾`, body: "Tu resumen semanal está listo cuando quieras." }),
  },
  winback: {
    en: (n) => ({ title: `${n} says hi 🐾`, body: "Something nice is waiting for you in PawPi." }),
    es: (n) => ({ title: `${n} te manda un saludo 🐾`, body: "Hay algo lindo esperándote en PawPi." }),
  },
  booking_confirmed: {
    en: () => ({ title: "Booking confirmed ✅", body: "Your booking is confirmed. Tap to see the details." }),
    es: () => ({ title: "Reserva confirmada ✅", body: "Tu reserva está confirmada. Tocá para ver los detalles." }),
  },
  booking_declined: {
    en: () => ({ title: "An update on your booking", body: "This booking couldn't go ahead. You can pick another time or provider." }),
    es: () => ({ title: "Novedades de tu reserva", body: "Esta reserva no pudo concretarse. Podés elegir otro horario u otro proveedor." }),
  },
  booking_cancelled: {
    en: () => ({ title: "Booking cancelled", body: "A booking was cancelled. Tap to see what's next." }),
    es: () => ({ title: "Reserva cancelada", body: "Se canceló una reserva. Tocá para ver cómo seguir." }),
  },
  booking_payment_expired: {
    en: () => ({ title: "Booking not paid", body: "The payment didn't go through, so the time was released. Book again to keep a slot." }),
    es: () => ({ title: "Reserva sin pagar", body: "El pago no se completó y el horario se liberó. Reservá de nuevo para asegurar un turno." }),
  },
  booking_refunded: {
    en: () => ({ title: "Refund sent", body: "The business refunded your cancelled booking. Mercado Pago returns it to your card or account." }),
    es: () => ({ title: "Reembolso enviado", body: "El negocio reembolsó tu reserva cancelada. Mercado Pago lo devuelve a tu tarjeta o cuenta." }),
  },
  booking_rescheduled: {
    en: () => ({ title: "Booking moved 🗓️", body: "Your booking has a new time. Tap to see the details." }),
    es: () => ({ title: "Reserva reprogramada 🗓️", body: "Tu reserva tiene un nuevo horario. Tocá para ver los detalles." }),
  },
  adoption_approved: {
    en: () => ({ title: "Good news about your application 🐾", body: "Your adoption application was approved. Tap to see the next steps." }),
    es: () => ({ title: "Buenas noticias sobre tu solicitud 🐾", body: "Tu solicitud de adopción fue aprobada. Tocá para ver los próximos pasos." }),
  },
  adoption_declined: {
    en: () => ({ title: "An update on your application", body: "Your adoption application wasn't selected this time. Tap to read the message." }),
    es: () => ({ title: "Novedades de tu solicitud", body: "Esta vez tu solicitud de adopción no fue seleccionada. Tocá para leer el mensaje." }),
  },
  walk_request_accepted: {
    en: () => ({ title: "A walker said yes 🐕", body: "A walker accepted your request. Tap to see the details." }),
    es: () => ({ title: "Un paseador dijo que sí 🐕", body: "Un paseador aceptó tu solicitud. Tocá para ver los detalles." }),
  },
  lost_alert: {
    en: () => ({ title: "Lost pet alert", body: "There's news about a lost pet. Tap to see the details." }),
    es: () => ({ title: "Alerta de mascota perdida", body: "Hay novedades sobre una mascota perdida. Tocá para ver los detalles." }),
  },
  // Generic on purpose, like biz_message: no name on a lock screen.
  dm_message: {
    en: () => ({ title: "New message 💬", body: "You have a new message. Tap to read it." }),
    es: () => ({ title: "Nuevo mensaje 💬", body: "Tenés un mensaje nuevo. Tocá para leerlo." }),
  },
  // Family sharing (PR 4). Generic on purpose: the push carries no names (the bell row has the sentence).
  pet_share_invite: {
    en: () => ({ title: "You're invited 🐾", body: "Someone invited you to help care for a dog. Tap to see it." }),
    es: () => ({ title: "Te invitaron 🐾", body: "Alguien te invitó a ayudar a cuidar a un perro. Tocá para verlo." }),
  },
  pet_share_accepted: {
    en: () => ({ title: "Invitation accepted 🐾", body: "Someone accepted your invitation to share a dog." }),
    es: () => ({ title: "Invitación aceptada 🐾", body: "Alguien aceptó tu invitación para compartir un perro." }),
  },
  pet_share_declined: {
    en: () => ({ title: "An update on your invitation", body: "Someone declined your invitation to share a dog." }),
    es: () => ({ title: "Novedades de tu invitación", body: "Alguien rechazó tu invitación para compartir un perro." }),
  },
  pet_share_revoked: {
    en: () => ({ title: "Shared access changed", body: "You no longer have access to a shared dog." }),
    es: () => ({ title: "Cambió un acceso compartido", body: "Ya no tenés acceso a un perro compartido." }),
  },
  pet_share_left: {
    en: () => ({ title: "Shared care update", body: "Someone stopped helping care for a dog you share." }),
    es: () => ({ title: "Novedades del cuidado compartido", body: "Alguien dejó de ayudar a cuidar a un perro que compartís." }),
  },
  pet_share_owner_deleted: {
    en: () => ({ title: "A shared dog was removed", body: "The owner deleted their account, so a dog is no longer shared with you." }),
    es: () => ({ title: "Se quitó un perro compartido", body: "El dueño borró su cuenta, así que un perro ya no está compartido con vos." }),
  },
  // Generic on purpose, like the sharing pushes: no names and nothing medical.
  care_access_requested: {
    en: () => ({ title: "A vet asks for access 🐾", body: "Nothing is shared unless you approve it. Tap to see the request." }),
    es: () => ({ title: "Una veterinaria pide acceso 🐾", body: "No se comparte nada si no lo aprobás. Tocá para ver el pedido." }),
  },
  care_share_accepted: {
    en: () => ({ title: "Your invitation was accepted", body: "A vet can now see what you chose. Tap to see who has access." }),
    es: () => ({ title: "Aceptaron tu invitación", body: "Una veterinaria ya puede ver lo que elegiste. Tocá para ver quién tiene acceso." }),
  },
  care_share_declined: {
    en: () => ({ title: "Your invitation was declined", body: "Nothing was shared. Tap to see who has access." }),
    es: () => ({ title: "Rechazaron tu invitación", body: "No se compartió nada. Tocá para ver quién tiene acceso." }),
  },
  // Generic on purpose: no medicine names on a lock screen.
  care_plan_sent: {
    en: () => ({ title: "A treatment to review 💊", body: "Your vet sent reminders to review. Nothing starts until you accept." }),
    es: () => ({ title: "Un tratamiento para revisar 💊", body: "Tu veterinaria te mandó recordatorios para revisar. No empieza nada hasta que los aceptes." }),
  },
  // Generic on purpose: nothing medical on a lock screen, and no count (the bell row carries both).
  record_import_ready: {
    en: () => ({ title: "A document is ready to check 📄", body: "We read it and wrote down what it says. Nothing is saved until you accept it." }),
    es: () => ({ title: "Un documento listo para revisar 📄", body: "Lo leímos y anotamos lo que dice. No se guarda nada hasta que lo aceptes." }),
  },
  // Pack streaks (unit E7): names the friend's pet, like the weekly digest/win-back copy above.
  pack_invite: {
    en: (n) => ({ title: `${n} wants a streak 🔥`, body: "Tap to accept and start a pack streak together." }),
    es: (n) => ({ title: `${n} quiere una racha 🔥`, body: "Tocá para aceptar y arrancar una racha en manada." }),
  },
  pack_accepted: {
    en: (n) => ({ title: `${n} accepted 🔥`, body: "Your pack streak has started." }),
    es: (n) => ({ title: `¡${n} aceptó! 🔥`, body: "Arrancó tu racha en manada." }),
  },
  boop: {
    en: (n) => ({ title: `${n} sent a boop 👉`, body: "Close today's ring to keep the streak alive." }),
    es: (n) => ({ title: `${n} te mandó un boop 👉`, body: "Cerrá el anillo de hoy para mantener la racha." }),
  },
};

// The answer to a report (0207). The body is the notification's JSON ({ outcome, target_type, note, ... }): the title
// says what was decided, the banner shows the moderator's comment when there is one.
const REPORT_TARGET = {
  en: { post: "post", bark: "comment", forum_thread: "topic", forum_comment: "comment", dm_message: "message",
        provider_message: "message", review: "review", pet_profile: "profile", user_profile: "profile",
        adoption_listing: "adoption listing", event: "meetup", social_walk: "group walk", lost_report: "lost pet report",
        provider_post: "post", provider_post_comment: "comment" },
  // With the article: Spanish nouns carry gender ("la publicación", "el comentario").
  es: { post: "la publicación", bark: "el comentario", forum_thread: "el tema", forum_comment: "el comentario",
        dm_message: "el mensaje", provider_message: "el mensaje", review: "la reseña", pet_profile: "el perfil",
        user_profile: "el perfil", adoption_listing: "la publicación de adopción", event: "la juntada",
        social_walk: "el paseo grupal", lost_report: "el aviso de mascota perdida", provider_post: "la publicación",
        provider_post_comment: "el comentario" },
};
const PUSH_NOTE_MAX = 140;

export function renderReportResolvedPush(lang, body) {
  let payload = null;
  try {
    payload = typeof body === "string" ? JSON.parse(body) : null;
  } catch {
    payload = null;
  }
  const removed = payload?.outcome === "actioned";
  const target = REPORT_TARGET[lang][payload?.target_type] || (lang === "en" ? "content" : "el contenido");
  let note = typeof payload?.note === "string" ? payload.note.trim() : "";
  if (note.length > PUSH_NOTE_MAX) note = `${note.slice(0, PUSH_NOTE_MAX - 1)}…`;
  const preset = REPORT_PRESET_COPY[lang][payload?.preset] || null;
  // Same wording as Meta's report updates: thank the reporter, say what happened, never harsh.
  if (lang === "en") {
    const title = "Thanks for your report";
    const fallback = removed
      ? `We removed the ${target} you reported because it goes against our Community Guidelines.`
      : `We reviewed the ${target} you reported. It doesn't go against our Community Guidelines.`;
    return { title, body: note ? `${fallback} Note from our team: “${note}”` : preset ? `${fallback} ${preset}` : fallback };
  }
  const title = "Gracias por tu reporte";
  const fallback = removed
    ? `Eliminamos ${target} que reportaste porque no cumple nuestras Normas comunitarias.`
    : `Revisamos ${target} que reportaste. No va en contra de nuestras Normas comunitarias.`;
  return { title, body: note ? `${fallback} Nota de nuestro equipo: “${note}”` : preset ? `${fallback} ${preset}` : fallback };
}

// "We removed your post": what was removed and why, never who reported it (Meta-style wording).
export function renderContentRemovedPush(lang, body) {
  let payload = null;
  try {
    payload = typeof body === "string" ? JSON.parse(body) : null;
  } catch {
    payload = null;
  }
  const target = REPORT_TARGET[lang][payload?.target_type] || (lang === "en" ? "content" : "el contenido");
  const preset = REPORT_PRESET_COPY[lang][payload?.preset] || null;
  if (lang === "en") {
    const base = "It goes against our Community Guidelines, so other people can no longer see it.";
    return { title: `We removed your ${target}`, body: preset ? `${base} ${preset}` : base };
  }
  // "tu publicación" / "tu comentario": drop the article, keep the noun.
  const noun = target.replace(/^(la|el) /, "");
  const base = "No cumple nuestras Normas comunitarias, así que otras personas ya no pueden verlo.";
  return { title: `Eliminamos tu ${noun}`, body: preset ? `${base} ${preset}` : base };
}

/** Short bilingual banner copy for an owner notification. Pure. Positive, no guilt, no health claims. */
export function renderOwnerPushContent(type, locale, { petName, body } = {}) {
  const lang = locale === "en" ? "en" : "es";
  if (type === "report_resolved") return renderReportResolvedPush(lang, body);
  if (type === "content_removed") return renderContentRemovedPush(lang, body);
  const entry = COPY[type];
  if (!entry) {
    return lang === "en"
      ? { title: "PawPi", body: "You have a new notification." }
      : { title: "PawPi", body: "Tenés una nueva notificación." };
  }
  const name = (petName && String(petName).trim()) || (lang === "en" ? "Your pup" : "Tu compañero");
  return entry[lang](name);
}

async function readPref(recipient, category) {
  return softV2(async () => {
    const rows = await sql`SELECT app_notification_pref_enabled(${recipient}, ${category}) AS enabled`;
    const v = rows?.[0]?.enabled;
    return typeof v === "boolean" ? v : undefined;
  }, ownerCategoryDefault(category) ? true : undefined);
}

async function readLocale(recipient) {
  return softV2(async () => {
    const rows = await sql`SELECT app_recipient_locale(${recipient}) AS locale`;
    return rows?.[0]?.locale === "en" ? "en" : "es";
  }, "es");
}

// Recipient's quiet-hours settings + zone via the DEFINER reader (0132). Table missing / DB trouble → the defaults
// (22:00-08:00, enabled) with no stored zone (America/Buenos_Aires fallback), i.e. quiet hours still apply.
async function readQuietSettings(recipient) {
  return softV2(
    async () => {
      const rows = await sql`SELECT * FROM app_recipient_notification_settings(${recipient})`;
      const row = rows?.[0];
      return { settings: normalizeQuietSettings(row), timezone: row?.timezone ?? null };
    },
    { settings: normalizeQuietSettings(null), timezone: null },
  );
}

/**
 * Do this person's own notification settings let the phone ring now? For a send that does not go through
 * pushForOwnerNotification (the finder push to family members and caregivers). A category the person switched off
 * stops it; so do quiet hours, which exist only while notifications v2 is on (its tables are not read otherwise).
 * No stored choice = allowed. Never throws.
 */
export async function ownerSettingsAllowPush(recipient, category, now = new Date()) {
  if ((await readPref(recipient, category)) === false) return false;
  if (!isNotifV2Enabled()) return true;
  const { settings, timezone } = await readQuietSettings(recipient);
  return !isInQuietHours(settings, timezone, now);
}

/**
 * Push one owner notification if (and only if) the flag is on and the owner's rules allow it:
 *   category preference (promotional = opt-in) → quiet hours (owner-local) → valid token → daily cap.
 * Quiet hours / cap / opt-out only stop the PHONE; the in-app bell row is always written by the caller first.
 * @returns {Promise<{pushed:boolean, skipped?:string, sent?:number}>}
 */
export async function pushForOwnerNotification({ recipient, type, subjectRef = null, petName = null, body = null, now = new Date() }) {
  try {
    if (!isNotifV2Enabled()) return { pushed: false, skipped: "disabled" };
    const info = ownerPushTypeInfo(type);
    if (!info || recipient == null) return { pushed: false, skipped: "not-an-owner-push-type" };

    const pref = await readPref(recipient, info.category);
    if (!decideOwnerPush(info, pref)) return { pushed: false, skipped: "pref" };

    const { settings, timezone } = await readQuietSettings(recipient);
    if (isInQuietHours(settings, timezone, now)) return { pushed: false, skipped: "quiet-hours" };

    const locale = await readLocale(recipient);
    const content = renderOwnerPushContent(type, locale, { petName, body });
    // The cap is enforced atomically inside sendPush, only AFTER a valid token exists (no slot is spent on a push
    // that cannot be delivered).
    const result = await sendPush(
      recipient,
      { title: content.title, body: content.body, data: { type, subjectRef } },
      { type, category: info.category, subjectRef, cap: dailyPushCap() },
    );
    return { pushed: (result?.sent ?? 0) > 0, ...result };
  } catch (e) {
    console.error("[pushForOwnerNotification] non-fatal:", e?.message);
    return { pushed: false, skipped: "error" };
  }
}
