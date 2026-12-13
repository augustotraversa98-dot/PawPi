// calendarEntries — pure helpers for what a business adds to its own calendar by hand
// (provider_calendar_entries, migration 0174): an appointment taken by phone / walk-in, or a block of
// unavailable time. Validation + the client email copy live here so the routes stay thin and this stays
// unit-testable without a DB.
import { renderBrandedEmail } from "@/app/api/utils/email/layout";

export const ENTRY_KINDS = ["appointment", "block"];

// Longest single entry: a block can cover a holiday, but not a whole season by accident.
export const MAX_ENTRY_MINUTES = 31 * 24 * 60;

const LIMITS = {
  title: 120,
  client_name: 120,
  client_email: 254,
  client_phone: 40,
  pet_name: 80,
  pet_species: 40,
  notes: 2000,
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Trim a free-text field; empty → null. Over-long → an error code.
function text(value, field) {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== "string") return { error: `${field}_invalid` };
  const v = value.trim();
  if (!v) return { value: null };
  if (v.length > LIMITS[field]) return { error: `${field}_too_long` };
  return { value: v };
}

function instant(value) {
  if (typeof value !== "string" || !value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Validate a start/end pair. Returns { start, end } (Dates) or { error }.
export function validateRange(startsAt, endsAt) {
  const start = instant(startsAt);
  const end = instant(endsAt);
  if (!start || !end) return { error: "time_invalid" };
  if (end <= start) return { error: "end_before_start" };
  if ((end - start) / 60000 > MAX_ENTRY_MINUTES) return { error: "too_long" };
  return { start, end };
}

/**
 * Normalise a create (partial = false) or update (partial = true) body.
 * Returns { entry } with only the columns to write, or { error } with a stable code.
 * `kind` can't change on update (a block never turns into an appointment); the caller passes the stored one.
 */
export function normalizeEntryInput(body, { partial = false, kind: storedKind } = {}) {
  const b = body && typeof body === "object" ? body : {};
  const entry = {};
  const kind = partial ? storedKind : b.kind;
  if (!ENTRY_KINDS.includes(kind)) return { error: "kind_invalid" };
  if (!partial) entry.kind = kind;

  const hasStart = b.starts_at !== undefined;
  const hasEnd = b.ends_at !== undefined;
  if (!partial || hasStart || hasEnd) {
    if (!hasStart || !hasEnd) return { error: "time_invalid" };
    const r = validateRange(b.starts_at, b.ends_at);
    if (r.error) return { error: r.error };
    entry.starts_at = r.start.toISOString();
    entry.ends_at = r.end.toISOString();
  }

  const fields =
    kind === "block"
      ? ["title", "notes"]
      : ["client_name", "client_email", "client_phone", "pet_name", "pet_species", "notes"];
  for (const f of fields) {
    if (partial && b[f] === undefined) continue;
    const r = text(b[f], f);
    if (r.error) return { error: r.error };
    entry[f] = r.value;
  }
  if (entry.client_email && !EMAIL_RE.test(entry.client_email)) return { error: "client_email_invalid" };

  if (kind === "appointment") {
    if (b.service_id !== undefined || !partial) {
      if (b.service_id === undefined || b.service_id === null || b.service_id === "") {
        entry.service_id = null;
      } else {
        const id = Number(b.service_id);
        if (!Number.isInteger(id) || id <= 0) return { error: "service_invalid" };
        entry.service_id = id;
      }
    }
    // An appointment needs someone or some pet to be about.
    if (!partial && !entry.client_name && !entry.pet_name) return { error: "client_required" };
  }
  return { entry };
}

// The business's wall-clock for an instant, in its own zone and language.
export function formatWhen(isoStart, isoEnd, timeZone, lang = "es") {
  const locale = lang === "es" ? "es-AR" : "en-US";
  const zone = timeZone || "America/Argentina/Buenos_Aires";
  let dateFmt;
  let timeFmt;
  try {
    dateFmt = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", day: "numeric", month: "long" });
    timeFmt = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    dateFmt = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" });
    timeFmt = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  }
  const start = new Date(isoStart);
  const end = new Date(isoEnd);
  const sameDay = dateFmt.format(start) === dateFmt.format(end);
  if (sameDay) return `${dateFmt.format(start)}, ${timeFmt.format(start)}–${timeFmt.format(end)}`;
  return `${dateFmt.format(start)} ${timeFmt.format(start)} – ${dateFmt.format(end)} ${timeFmt.format(end)}`;
}

/**
 * The plain-text email to a client the business added by hand. `event` = 'created' | 'moved'.
 * Fixed copy on purpose: the business's free-text notes are never mailed (keeps this from being a way to
 * send arbitrary text from PawPi's domain). Returns { subject, text }.
 */
export function clientEmail({ event, providerName, clientName, petName, serviceName, startsAt, endsAt, timeZone, lang }) {
  const es = lang !== "en";
  const biz = providerName || (es ? "Tu veterinaria" : "Your vet");
  const when = formatWhen(startsAt, endsAt, timeZone, lang);
  const hi = clientName ? (es ? `Hola ${clientName},` : `Hi ${clientName},`) : es ? "Hola," : "Hi,";
  const forPet = petName ? (es ? ` para ${petName}` : ` for ${petName}`) : "";
  const subject =
    event === "moved"
      ? es
        ? `Tu turno en ${biz} cambió de horario`
        : `Your appointment at ${biz} was moved`
      : es
        ? `Tu turno en ${biz}`
        : `Your appointment at ${biz}`;
  const lead =
    event === "moved"
      ? es
        ? `${biz} cambió el horario de tu turno${forPet}. El nuevo horario es:`
        : `${biz} moved your appointment${forPet}. The new time is:`
      : es
        ? `${biz} agendó un turno${forPet}:`
        : `${biz} booked an appointment${forPet}:`;
  const lines = [hi, "", lead, "", when];
  if (serviceName) lines.push(es ? `Servicio: ${serviceName}` : `Service: ${serviceName}`);
  lines.push(
    "",
    es
      ? `Si necesitás cambiarlo, contactá directamente a ${biz}.`
      : `If you need to change it, please contact ${biz} directly.`,
    "",
    "PawPi",
  );
  const contact = es
    ? `Si necesitás cambiarlo, contactá directamente a ${biz}.`
    : `If you need to change it, please contact ${biz} directly.`;
  const { html } = renderBrandedEmail({
    lang: es ? "es" : "en",
    preheader: `${lead} ${when}`,
    kicker: biz,
    heading: subject,
    blocks: [
      { p: hi },
      { p: lead },
      { rows: [[es ? "Cuándo" : "When", when], [es ? "Servicio" : "Service", serviceName || null], [es ? "Mascota" : "Pet", petName || null]] },
      { p: contact },
    ],
  });
  return { subject, text: lines.join("\n"), html };
}

// The wall-clock date + time (HH:MM:00) of an instant in a business's time zone, for the
// legacy appointment_date / appointment_time columns of vet_appointments.
export function wallClockIn(instant, timeZone) {
  const opts = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  let dtf;
  try {
    dtf = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "America/Argentina/Buenos_Aires", ...opts });
  } catch {
    dtf = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", ...opts });
  }
  const p = {};
  for (const part of dtf.formatToParts(instant)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:00` };
}
