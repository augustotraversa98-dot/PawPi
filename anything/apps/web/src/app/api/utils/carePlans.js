// Treatment reminders a vet sends and the owner accepts (migration 0177, docs/vet-care-plans.md).
//
// The database decides who may send (app_care_plan_can_send: active staff of a vet business with ACTIVE access to the
// pet's record) and who may answer (app_respond_care_plan: the pet's owner or an active family member). Nothing reminds
// until the owner or family accepts: accepting creates an ordinary medication routine in the same request.
//
// Notifications never fail the action they follow (savepoints, safeNotifyIsolated).

import sql from "./sql";
import { withSavepoint } from "./requestContext";
import { safeNotifyIsolated } from "./notify";
import { publicOwnerName } from "./ownerDisplay";
import { isMissingSchema } from "./recordLink";

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Every N hours from a first time, within one day: 12 h from 08:00 → 08:00, 20:00. */
export function timesEvery(intervalHours, firstTime) {
  const h = Number(intervalHours);
  if (!Number.isInteger(h) || h < 1 || h > 24 || 24 % h !== 0 || !TIME_RE.test(String(firstTime ?? ""))) return null;
  const [hh, mm] = String(firstTime).split(":").map(Number);
  const out = [];
  for (let k = 0; k < 24 / h; k += 1) {
    const total = (hh + k * h) % 24;
    out.push(`${String(total).padStart(2, "0")}:${String(mm).padStart(2, "0")}`);
  }
  return out.sort();
}

/** The same schedule moved so that its first time is `firstTime` (the owner's "Change times"). */
export function shiftTimes(times, firstTime) {
  if (!Array.isArray(times) || times.length === 0 || !TIME_RE.test(String(firstTime ?? ""))) return null;
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const sorted = [...times].sort();
  const delta = toMin(firstTime) - toMin(sorted[0]);
  const shifted = sorted.map((t) => {
    const m = (((toMin(t) + delta) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  });
  return [...new Set(shifted)].sort();
}

const isoDay = (d) => {
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toISOString().slice(0, 10);
};

/** The routine's start and end days: the course runs its full length from acceptance (or the vet's start, if later). */
export function courseDates(plan, todayIso) {
  const start = isoDay(plan.start_date);
  const from = start && start > todayIso ? start : todayIso;
  if (!plan.duration_days) return { startDate: from, endDate: null };
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + Number(plan.duration_days) - 1);
  return { startDate: from, endDate: end.toISOString().slice(0, 10) };
}

/** A plan as the owner, family and the business read it. `status` is the effective one (a waiting plan past its date is expired). */
export function presentPlan(row) {
  const expired = row.status === "waiting" && row.expires_at && new Date(row.expires_at) <= new Date();
  return {
    id: row.id,
    petId: row.pet_id,
    petName: row.pet_name ?? null,
    providerId: row.provider_id,
    providerName: row.provider_name ?? null,
    // The business's public page (published only), for "View profile" from the treatment and its routine.
    providerSlug: row.provider_slug ?? null,
    sentByName: row.sent_by_name ?? null,
    kind: row.kind,
    title: row.title,
    dose: row.dose ?? null,
    times: row.times ?? [],
    durationDays: row.duration_days ?? null,
    startDate: isoDay(row.start_date),
    instructions: row.instructions ?? null,
    status: expired ? "expired" : row.status,
    routineId: row.routine_id ?? null,
    // Accepted and still running (no end, or its last day not yet past): the app warns when the phone can't ring.
    running:
      row.status === "accepted" &&
      row.routine_id != null &&
      (!row.duration_days ||
        (row.responded_at &&
          new Date(row.responded_at).getTime() + (Number(row.duration_days) + 1) * 86400000 > Date.now())),
    respondedByName: row.responded_by_name ?? null,
    respondedAt: row.responded_at ?? null,
    declineReason: row.decline_reason ?? null,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

const parseDetails = (stored) => {
  let prev = stored;
  if (typeof prev === "string") {
    try {
      prev = JSON.parse(prev);
    } catch {
      prev = null;
    }
  }
  return prev && typeof prev === "object" ? prev : null;
};

/** A routine created by accepting a vet's treatment (0177): its medication details carry the plan's id. */
export function isVetPrescribed(storedMedicationDetails) {
  return parseDetails(storedMedicationDetails)?.carePlanId != null;
}

/**
 * An edit of a routine a vet's treatment created keeps ALL the vet's medication details as stored (Tats, Dec 2026: the
 * owner accepts or declines a treatment, never edits it): the medicine, dose, prescriber, instructions and dates.
 * Used by PUT /api/routines, which also keeps the routine's title, schedule and notes.
 */
export function keepVetPrescriber(incoming, stored) {
  if (!incoming || typeof incoming !== "object") return incoming;
  const prev = parseDetails(stored);
  if (!prev || prev.carePlanId == null) return incoming;
  return { ...prev };
}

export const PLAN_SELECT = (where) => sql`
  SELECT c.*, pr.name AS provider_name, CASE WHEN pr.status = 'published' THEN pr.slug END AS provider_slug,
    pt.name AS pet_name,
    NULLIF(BTRIM(sb.full_name), '') AS sent_by_name,
    NULLIF(BTRIM(rb.full_name), '') AS responded_by_name
  FROM vet_care_plans c
  LEFT JOIN providers pr ON pr.id = c.provider_id
  LEFT JOIN pets pt ON pt.id = c.pet_id
  LEFT JOIN user_profiles sb ON sb.id = c.sent_by_user_id
  LEFT JOIN user_profiles rb ON rb.id = c.responded_by_user_id
  WHERE ${where}
  ORDER BY (c.status = 'waiting' AND c.expires_at > now()) DESC, c.id DESC
  LIMIT 100
`;

// ── changes a vet makes after sending (0188) ─────────────────────────────────────────────────────────────────
// A change to a waiting plan is applied at once ('applied'); a change to an accepted plan waits for the owner or family
// ('waiting' → 'accepted' / 'declined'), who can never edit the treatment themselves.

/** One change as the owner, family and the business read it: { field: { old, new } } in `values`. */
export function presentChange(row) {
  return {
    id: row.id,
    planId: row.plan_id,
    status: row.status,
    values: row.changed_values ?? {},
    changedByName: row.changed_by_name ?? null,
    respondedByName: row.responded_by_name ?? null,
    respondedAt: row.responded_at ?? null,
    createdAt: row.created_at,
  };
}

/**
 * Adds `changes` (newest first) and `pendingChange` (the one waiting for an answer, or null) to presented plans.
 * Before 0188 is applied every plan gets none.
 */
export async function attachChanges(plans) {
  const ids = plans.map((p) => p.id);
  const byPlan = new Map();
  if (ids.length > 0) {
    try {
      const rows = await withSavepoint(
        () => sql`
          SELECT ch.*, NULLIF(BTRIM(cb.full_name), '') AS changed_by_name, NULLIF(BTRIM(rb.full_name), '') AS responded_by_name
          FROM vet_care_plan_changes ch
          LEFT JOIN user_profiles cb ON cb.id = ch.changed_by_user_id
          LEFT JOIN user_profiles rb ON rb.id = ch.responded_by_user_id
          WHERE ch.plan_id = ANY(${ids}::int[]) AND ch.status <> 'superseded'
          ORDER BY ch.id DESC
        `,
      );
      for (const r of rows) {
        if (!byPlan.has(r.plan_id)) byPlan.set(r.plan_id, []);
        byPlan.get(r.plan_id).push(presentChange(r));
      }
    } catch (error) {
      if (!isMissingSchema(error)) throw error;
    }
  }
  return plans.map((p) => {
    const changes = byPlan.get(p.id) ?? [];
    return { ...p, changes, pendingChange: changes.find((c) => c.status === "waiting") ?? null };
  });
}

const parseJson = (v) => {
  if (typeof v !== "string") return v && typeof v === "object" ? v : {};
  try {
    return JSON.parse(v) ?? {};
  } catch {
    return {};
  }
};

/**
 * The routine a vet's accepted treatment created, after the owner accepts a change: the routine takes the plan's new
 * values. Times the vet did not change stay as the owner set them; a new length counts from the routine's start day.
 * Returns the columns to write, or null when nothing in the routine changes.
 */
export function routineAfterChange(routine, plan, values) {
  const v = values ?? {};
  const details = { ...parseJson(routine.medication_details) };
  const out = {};
  if (v.title) {
    out.title = plan.title;
    details.medicationName = plan.title;
  }
  if (v.dose) {
    out.description = plan.dose ?? null;
    if (plan.dose) details.dose = plan.dose;
    else delete details.dose;
  }
  if (v.instructions) {
    out.notes = plan.instructions ?? null;
    if (plan.instructions) details.instructions = plan.instructions;
    else delete details.instructions;
  }
  if (v.times) {
    out.times = plan.times ?? [];
    out.frequency = out.times.length === 2 ? "twice_daily" : "daily";
  }
  if (v.duration_days) {
    const start = typeof details.startDate === "string" ? details.startDate : null;
    if (!plan.duration_days) delete details.endDate;
    else if (start) {
      const end = new Date(`${start}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() + Number(plan.duration_days) - 1);
      details.endDate = end.toISOString().slice(0, 10);
    }
  }
  if (Object.keys(out).length === 0 && !v.duration_days) return null;
  return { ...out, medication_details: details };
}

// ── sentences (recipient's language; es-AR voseo) ─────────────────────────────────────────────────────────────
function scheduleWords(lang, plan) {
  const n = (plan.times ?? []).length;
  const often =
    lang === "en"
      ? n === 1 ? "once a day" : `${n} times a day`
      : n === 1 ? "una vez al día" : `${n} veces al día`;
  if (!plan.duration_days) return often;
  return lang === "en"
    ? `${often} for ${plan.duration_days} day${plan.duration_days === 1 ? "" : "s"}`
    : `${often} durante ${plan.duration_days} día${plan.duration_days === 1 ? "" : "s"}`;
}

export function sentBody(locale, { vetName, petName, plan }) {
  const lang = locale === "en" ? "en" : "es";
  const vet = (vetName && String(vetName).trim()) || (lang === "en" ? "Your vet" : "Tu veterinaria");
  const pet = (petName && String(petName).trim()) || (lang === "en" ? "your dog" : "tu perro");
  const what = `${plan.title}${plan.dose ? ` (${plan.dose})` : ""}`;
  return lang === "en"
    ? `${vet} sent a treatment for ${pet}: ${what}, ${scheduleWords(lang, plan)}. Review it to turn on the reminders.`
    : `${vet} te mandó un tratamiento para ${pet}: ${what}, ${scheduleWords(lang, plan)}. Revisalo para activar los recordatorios.`;
}

export function answeredBody(locale, { ownerName, petName, accepted, title }) {
  const lang = locale === "en" ? "en" : "es";
  const who = (ownerName && String(ownerName).trim()) || (lang === "en" ? "The owner" : "El dueño");
  const pet = (petName && String(petName).trim()) || (lang === "en" ? "the dog" : "el perro");
  if (lang === "en") return `${who} ${accepted ? "accepted" : "declined"} ${pet}'s treatment: ${title}.`;
  return `${who} ${accepted ? "aceptó" : "rechazó"} el tratamiento de ${pet}: ${title}.`;
}

/** Tell the pet's owner and its active family members. `subject_ref` is the PET id. */
export async function notifyPlanSent({ plan, actor }) {
  try {
    let people = [];
    await withSavepoint(async () => {
      people = await sql`
        SELECT u.recipient, u.pet_name, app_recipient_locale(u.recipient) AS locale,
          (SELECT name FROM providers WHERE id = ${plan.provider_id}) AS vet_name
        FROM app_care_plan_recipients(${plan.id}) AS u
        ORDER BY u.recipient
      `;
    });
    for (const p of people) {
      await safeNotifyIsolated({
        recipient: p.recipient,
        actor,
        type: "care_plan_sent",
        subjectRef: String(plan.pet_id),
        body: sentBody(p.locale, { vetName: p.vet_name, petName: p.pet_name, plan }),
      });
    }
  } catch (e) {
    console.error("[notifyPlanSent] non-fatal:", e?.message);
  }
}

/** Tell the sending business's team that the owner accepted or declined. `subject_ref` is the PET id. */
export async function notifyPlanAnswered({ plan, accepted, actor }) {
  try {
    let team = [];
    await withSavepoint(async () => {
      team = await sql`
        SELECT s.id AS recipient, app_recipient_locale(s.id) AS locale,
          (SELECT full_name FROM user_profiles WHERE id = ${actor}) AS full_name,
          (SELECT name FROM pets WHERE id = ${plan.pet_id}) AS pet_name
        FROM app_provider_active_staff_ids(${[plan.provider_id]}::int[]) AS s(id)
        WHERE s.id <> ${actor}
        ORDER BY s.id
      `;
    });
    for (const m of team) {
      await safeNotifyIsolated({
        recipient: m.recipient,
        actor,
        type: "care_plan_answered",
        subjectRef: String(plan.pet_id),
        body: answeredBody(m.locale, { ownerName: publicOwnerName(m), petName: m.pet_name, accepted, title: plan.title }),
      });
    }
  } catch (e) {
    console.error("[notifyPlanAnswered] non-fatal:", e?.message);
  }
}

export function changedBody(locale, { vetName, petName, title }) {
  const lang = locale === "en" ? "en" : "es";
  const vet = (vetName && String(vetName).trim()) || (lang === "en" ? "Your vet" : "Tu veterinaria");
  const pet = (petName && String(petName).trim()) || (lang === "en" ? "your dog" : "tu perro");
  return lang === "en"
    ? `${vet} changed ${pet}'s treatment: ${title}. Review the change to accept or decline it.`
    : `${vet} cambió el tratamiento de ${pet}: ${title}. Revisá el cambio para aceptarlo o rechazarlo.`;
}

export function changeAnsweredBody(locale, { ownerName, petName, accepted, title }) {
  const lang = locale === "en" ? "en" : "es";
  const who = (ownerName && String(ownerName).trim()) || (lang === "en" ? "The owner" : "El dueño");
  const pet = (petName && String(petName).trim()) || (lang === "en" ? "the dog" : "el perro");
  if (lang === "en") return `${who} ${accepted ? "accepted" : "declined"} your change to ${pet}'s treatment: ${title}.`;
  return `${who} ${accepted ? "aceptó" : "rechazó"} tu cambio en el tratamiento de ${pet}: ${title}.`;
}

/** Tell the owner and family that the vet changed an accepted treatment (0188). Reuses the care_plan_sent type. */
export async function notifyPlanChanged({ plan, changeId, actor }) {
  try {
    let people = [];
    await withSavepoint(async () => {
      people = await sql`
        SELECT u.recipient, u.pet_name, app_recipient_locale(u.recipient) AS locale,
          (SELECT name FROM providers WHERE id = ${plan.provider_id}) AS vet_name
        FROM app_care_plan_change_recipients(${changeId}) AS u
        ORDER BY u.recipient
      `;
    });
    for (const p of people) {
      await safeNotifyIsolated({
        recipient: p.recipient,
        actor,
        type: "care_plan_sent",
        subjectRef: String(plan.pet_id),
        body: changedBody(p.locale, { vetName: p.vet_name, petName: p.pet_name, title: plan.title }),
      });
    }
  } catch (e) {
    console.error("[notifyPlanChanged] non-fatal:", e?.message);
  }
}

/** Tell the business's team the owner accepted or declined a change (0188). Reuses the care_plan_answered type. */
export async function notifyChangeAnswered({ plan, accepted, actor }) {
  try {
    let team = [];
    await withSavepoint(async () => {
      team = await sql`
        SELECT s.id AS recipient, app_recipient_locale(s.id) AS locale,
          (SELECT full_name FROM user_profiles WHERE id = ${actor}) AS full_name,
          (SELECT name FROM pets WHERE id = ${plan.pet_id}) AS pet_name
        FROM app_provider_active_staff_ids(${[plan.provider_id]}::int[]) AS s(id)
        WHERE s.id <> ${actor}
        ORDER BY s.id
      `;
    });
    for (const m of team) {
      await safeNotifyIsolated({
        recipient: m.recipient,
        actor,
        type: "care_plan_answered",
        subjectRef: String(plan.pet_id),
        body: changeAnsweredBody(m.locale, { ownerName: publicOwnerName(m), petName: m.pet_name, accepted, title: plan.title }),
      });
    }
  } catch (e) {
    console.error("[notifyChangeAnswered] non-fatal:", e?.message);
  }
}
