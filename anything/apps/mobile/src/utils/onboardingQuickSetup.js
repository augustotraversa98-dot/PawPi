// Onboarding quick-setup (Focus → Tracking → Health → Recap): turns what the owner picked into REAL rows through the
// EXISTING creation paths, and reads them back for the recap.
//   • routines      → routinesStore.addRoutine (the same call More → Reminders & Routines and Quick add use), with the
//                     same item shapes the routine forms save, so every one is a normal, fully editable routine.
//   • vet visit     → POST /api/vet-appointments (the Vet appointment form's route + payload).
//   • "already done"→ POST /api/health/medical-care-logs, exactly what "Mark given / completed" on Health → Today sends;
//                     for a vaccine that one statement also writes the pet_vaccinations (vaccination history) row.
//                     A past annual checkup is a completed vet visit (as Quick add records one).
//   • clinic history→ POST /api/vet-record/conditions, /api/vet-record/allergies, /api/health/medications.
// Nothing here is onboarding-only storage. Skipped categories / items produce no operation at all.

import { speciesT } from "@/utils/speciesCopy";
import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { DEFAULT_WALK } from "@/constants/walkRoutineDefaults";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { getDisplayAgeParts } from "@/utils/petAge";
import { shiftDay, firstRingDay } from "@/utils/smartEntry/review";
import { HEALTH_CHECKLIST, PUPPY_MONTHS } from "@/data/onboardingHealthChecklist";

export const FOCUS = { HEALTH: "health", TRACKING: "tracking", SOCIAL: "social", TRAINING: "training" };
export const FOCUS_OPTIONS = [FOCUS.HEALTH, FOCUS.TRACKING, FOCUS.SOCIAL, FOCUS.TRAINING];

// Which quick-setup steps follow the focus screen, in order. Social / Training never add a step.
export function setupStepsFor(focus = []) {
  const steps = [];
  if (focus.includes(FOCUS.TRACKING)) steps.push("tracking");
  if (focus.includes(FOCUS.HEALTH)) steps.push("health");
  return steps;
}

// The first interview by voice (guided Quick add) is offered only when the owner picked Health or Tracking, and asks about
// what they picked: Health → vaccines, parasites, medication, allergies, conditions; Tracking → vaccines, food, walks,
// weight. Topic keys are the guided Quick add's (utils/smartEntry/guided.js); the species filter is applied there.
const INTERVIEW_TOPICS = {
  [FOCUS.HEALTH]: ["rabies", "core_vaccine", "deworming", "flea_tick", "medications", "allergies", "conditions"],
  [FOCUS.TRACKING]: ["rabies", "core_vaccine", "food", "walks", "weight"],
};
export function interviewTopicsFor(focus = []) {
  const wanted = new Set(FOCUS_OPTIONS.filter((k) => focus.includes(k)).flatMap((k) => INTERVIEW_TOPICS[k] || []));
  // In the guided order (vaccines first), each once.
  return ["rabies", "core_vaccine", "deworming", "flea_tick", "food", "walks", "weight", "medications", "allergies", "conditions"].filter((k) =>
    wanted.has(k),
  );
}

/**
 * Save the owner's focus picks on their profile (PUT /api/user-profile/onboarding-focus, migration 0170) for later
 * personalisation. Only called when the step is completed with at least one pick: a skipped step sends nothing, so the
 * stored value stays empty. Fire-and-forget: it never throws and never holds up onboarding.
 */
export async function saveOnboardingFocus(focus, fetchImpl = fetch) {
  const picked = FOCUS_OPTIONS.filter((k) => Array.isArray(focus) && focus.includes(k));
  if (picked.length === 0) return false;
  try {
    const res = await fetchImpl("/api/user-profile/onboarding-focus", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ focus: picked }),
    });
    return !!res?.ok;
  } catch {
    return false;
  }
}

export function isPuppy(pet, now = new Date()) {
  const parts = getDisplayAgeParts(pet, now);
  if (!parts) return false;
  return parts.years * 12 + parts.months < PUPPY_MONTHS;
}

const str = (v) => {
  const s = v == null ? "" : String(v).trim();
  return s === "" ? null : s;
};

/** Free text / tags → a clean list ("a, b; c" or one per line). */
export function splitTags(text) {
  return String(text ?? "")
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Monday = 0 … Sunday = 6, the routine forms' weekday numbering. */
const mondayIndex = (date) => (date.getDay() + 6) % 7;

// Local noon of a calendar day, as the instant sent for a back-dated "already done" log (given_at::date stays that day).
function noonOf(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0).toISOString();
}

// ---------------------------------------------------------------------------------------------------------------
// Tracking categories → routines / vet appointment
// ---------------------------------------------------------------------------------------------------------------

export function feedingRoutine(petId, meals) {
  const clean = meals
    .filter((m) => m?.time)
    .map((m) => ({
      name: String(m.name ?? "").trim(),
      time: m.time,
      frequency: "daily",
      days: [],
      reminderEnabled: true,
      timeSensitive: true,
      notes: "",
    }));
  if (clean.length === 0) return null;
  return {
    type: "feeding",
    petId,
    isActive: true,
    meals: clean,
    times: clean.map((m) => m.time),
    frequency: "custom",
    days: [],
    notificationEnabled: true,
    timeSensitive: true,
    notes: "",
    title: "Feeding",
    description: `${clean.length} meal${clean.length > 1 ? "s" : ""} per day`,
  };
}

export function walkRoutine(petId, walks, frequency, t) {
  const clean = walks
    .filter((w) => w?.time)
    .map((w) => ({
      ...DEFAULT_WALK,
      name: String(w.name ?? "").trim() || t("walkRoutine.walkName"),
      time: w.time,
      frequency: frequency || "daily",
    }));
  if (clean.length === 0) return null;
  return {
    type: "walk",
    petId,
    isActive: true,
    walks: clean,
    times: clean.map((w) => w.time),
    title: "Walks",
    description: `${clean.length} walk${clean.length > 1 ? "s" : ""} per day`,
  };
}

function wellnessItem({ frequency, time, startDate, preferredDay, dueImmediately }, idx = 0) {
  return {
    id: `wellness_general_${Date.now()}_${idx}`,
    checkType: "general",
    name: null,
    frequency,
    preferredDay,
    preferredTime: time || "09:00",
    startDate,
    days: [],
    intervalHours: null,
    reminderTiming: null,
    areasToInclude: null,
    observations: null,
    unit: null,
    description: null,
    reminderEnabled: true,
    timeSensitive: false,
    notes: "",
    active: true,
    ...(dueImmediately ? { dueImmediately: true } : {}),
  };
}

export function wellnessRoutine(petId, items) {
  const first = items[0];
  return {
    type: "wellness_check",
    petId,
    isActive: true,
    wellnessCheckSchedule: items,
    frequency: first.frequency,
    preferredDay: first.preferredDay,
    times: [first.preferredTime],
    days: first.preferredDay != null ? [first.preferredDay] : [],
    notificationEnabled: true,
    timeSensitive: false,
    notes: "",
    title: "Wellness Check",
    description: `${items.length} check${items.length > 1 ? "s" : ""}`,
  };
}

/** Tracking → Health checks: one recurring general check (weekly on today's weekday, or monthly from today). */
export function healthCheckRoutine(petId, { frequency, time }, now = new Date()) {
  const freq = frequency === "monthly" ? "monthly" : "weekly";
  return wellnessRoutine(petId, [
    wellnessItem({ frequency: freq, time, startDate: getLocalPostDateString(now), preferredDay: mondayIndex(now) }),
  ]);
}

/** Tracking → Vet appointments: the Vet appointment form's payload (future visit, reminder the day before). */
export function vetAppointmentBody(petId, vet, t) {
  if (!vet?.date) return null;
  const reason = str(vet.reason);
  return {
    petId,
    title: reason || t("onboardingSetup.tracking.vet.defaultTitle"),
    appointmentDate: vet.date,
    appointmentTime: vet.time || "10:00",
    clinic: str(vet.clinic),
    veterinarian: null,
    reasonForVisit: reason,
    notes: null,
    reminderEnabled: true,
    timeSensitive: true,
    reminderTiming: "1_day_before",
    addToCalendar: false,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Health checklist → Medical Care items (+ logs), Wellness item (+ completed visit)
// ---------------------------------------------------------------------------------------------------------------

/**
 * When the next one is due: `months` after an "already done" date, or today for "still needs doing". A next date that
 * has already come (e.g. flea treatment given 3 months ago) is due NOW, not silently skipped to the following repeat.
 * → { nextDue, dueImmediately }
 */
export function nextDueFor(entry, months, today) {
  if (entry.state === "done" && entry.date) {
    const next = shiftDay(entry.date, months, 0);
    if (next > today) return { nextDue: next, dueImmediately: false };
  }
  return { nextDue: today, dueImmediately: true };
}

/** One Medical Care item, in the shape MedicalCareRoutineModal saves, for a checklist entry ("done" | "todo"). */
export function medicalItemFor(def, entry, { label, today, now = new Date() }) {
  const { nextDue, dueImmediately } = nextDueFor(entry, def.months, today);
  const isVaccine = def.subtype === "vaccine";
  // A vaccine reminder rings a week ahead (the form's default) while that moment is still to come; otherwise on the day.
  const lead = isVaccine && !dueImmediately && shiftDay(nextDue, 0, -7) >= firstRingDay(now) ? "1w" : "on_due";
  return {
    ...defaultItemFor(def.subtype),
    name: label,
    frequency: def.cadence,
    repeatInterval: def.cadence,
    nextDue,
    lastGiven: entry.state === "done" ? entry.date || "" : "",
    startDate: today,
    reminderTiming: lead,
    reminderEnabled: true,
    ...(dueImmediately ? { dueImmediately: true } : {}),
  };
}

export function medicalCareRoutine(petId, items) {
  return {
    type: "medical_care",
    petId,
    isActive: true,
    medicalCareItems: items,
    title: "Medical Care",
    description: `${items.length} care item${items.length > 1 ? "s" : ""}`,
    notificationEnabled: true,
  };
}

/** The POST body that records an "already done" item, the same body Health → Today's "Mark given" sends. */
export function doneLogBody(petId, routineId, item, date) {
  return {
    petId,
    routineId,
    medicalCareItemId: item.id,
    careType: item.type,
    name: item.name,
    dose: null,
    givenAt: noonOf(date),
    status: item.type === "vaccine" ? "completed" : "given",
    notes: null,
    reactionOrIssue: null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------------------------------------------

export function emptyCreated() {
  return {
    routineIds: [],
    vetAppointmentIds: [],
    medicalLogIds: [],
    conditionIds: [],
    allergyIds: [],
    medicationIds: [],
    failed: 0,
  };
}

export function mergeCreated(a, b) {
  const out = emptyCreated();
  for (const key of Object.keys(out)) {
    out[key] = key === "failed" ? (a?.failed || 0) + (b?.failed || 0) : [...(a?.[key] || []), ...(b?.[key] || [])];
  }
  return out;
}

async function postJson(fetchImpl, url, body) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res?.ok) throw new Error(`save ${res?.status}`);
  return res.json();
}

/**
 * Tracking step. `tracking` = { food:{on,meals}, walks:{on,walks,frequency}, checks:{on,frequency,time},
 * vet:{on,date,time,clinic,reason} }. Vaccines are handled by runHealthChecklist. Each category is independent: one
 * failure is counted and the others still save. NEVER throws.
 */
export async function runTrackingSetup(tracking, { petId, t, addRoutine, fetchImpl = fetch, now = new Date() }) {
  const created = emptyCreated();
  const routines = [];
  if (tracking.food?.on) routines.push(feedingRoutine(petId, tracking.food.meals || []));
  if (tracking.walks?.on) routines.push(walkRoutine(petId, tracking.walks.walks || [], tracking.walks.frequency, t));
  if (tracking.checks?.on) routines.push(healthCheckRoutine(petId, tracking.checks, now));
  for (const routine of routines.filter(Boolean)) {
    try {
      const saved = await addRoutine(routine);
      created.routineIds.push(String(saved.id));
    } catch {
      created.failed += 1;
    }
  }
  const vet = tracking.vet?.on ? vetAppointmentBody(petId, tracking.vet, t) : null;
  if (vet) {
    try {
      const data = await postJson(fetchImpl, "/api/vet-appointments", vet);
      const id = data?.appointment?.id ?? data?.id;
      if (id != null) created.vetAppointmentIds.push(String(id));
    } catch {
      created.failed += 1;
    }
  }
  return created;
}

/**
 * The vaccine & check checklist. `entries` = { [itemId]: { state: "skip"|"done"|"todo", date } }; `ids` limits which
 * checklist items are considered. Every non-skipped medical item goes into ONE Medical Care routine (as the manual form
 * groups them); each "done" one is then logged on its date. The checkup is its own Wellness Check routine. NEVER throws.
 */
export async function runHealthChecklist(entries, { petId, t, addRoutine, fetchImpl = fetch, now = new Date(), ids, species }) {
  const created = emptyCreated();
  const today = getLocalPostDateString(now);
  const defs = HEALTH_CHECKLIST.filter((d) => (!ids || ids.includes(d.id)) && ["done", "todo"].includes(entries?.[d.id]?.state));
  // The item name in the pet's own words (a cat's core vaccine is the feline triple, 0178).
  const label = (def) => speciesT(t, species, `onboardingSetup.health.items.${def.id}.title`);

  const medical = defs
    .filter((d) => d.kind === "medical")
    .map((def) => ({ def, entry: entries[def.id], item: medicalItemFor(def, entries[def.id], { label: label(def), today, now }) }));
  if (medical.length > 0) {
    try {
      const saved = await addRoutine(medicalCareRoutine(petId, medical.map((m) => m.item)));
      created.routineIds.push(String(saved.id));
      for (const m of medical.filter((x) => x.entry.state === "done" && x.entry.date)) {
        try {
          const data = await postJson(fetchImpl, "/api/health/medical-care-logs", doneLogBody(petId, saved.id, m.item, m.entry.date));
          if (data?.log?.id != null) created.medicalLogIds.push(String(data.log.id));
        } catch {
          created.failed += 1;
        }
      }
    } catch {
      created.failed += 1;
    }
  }

  const checkup = defs.find((d) => d.kind === "wellness");
  if (checkup) {
    const entry = entries[checkup.id];
    const { nextDue, dueImmediately } = nextDueFor(entry, checkup.months, today);
    try {
      const saved = await addRoutine(
        wellnessRoutine(petId, [
          wellnessItem({ frequency: checkup.cadence, time: "09:00", startDate: nextDue, preferredDay: null, dueImmediately }),
        ]),
      );
      created.routineIds.push(String(saved.id));
    } catch {
      created.failed += 1;
    }
    if (entry.state === "done" && entry.date) {
      try {
        const data = await postJson(fetchImpl, "/api/vet-appointments", {
          petId,
          title: label(checkup),
          appointmentDate: entry.date,
          appointmentTime: "09:00",
          reasonForVisit: label(checkup),
          status: "completed",
          reminderEnabled: false,
        });
        const id = data?.appointment?.id ?? data?.id;
        if (id != null) created.vetAppointmentIds.push(String(id));
      } catch {
        created.failed += 1;
      }
    }
  }
  return created;
}

/** Quick clinic history: one row per tag in the existing Vet Record / Medications tables. Blank writes nothing. */
export async function runClinicHistory(clinic, { petId, fetchImpl = fetch }) {
  const created = emptyCreated();
  const jobs = [
    ...splitTags(clinic?.conditions).map((c) => ["/api/vet-record/conditions", { petId, condition: c, status: "active" }, "conditionIds", "condition"]),
    ...splitTags(clinic?.allergies).map((a) => ["/api/vet-record/allergies", { petId, allergen: a }, "allergyIds", "allergy"]),
    ...splitTags(clinic?.medications).map((m) => ["/api/health/medications", { petId, name: m }, "medicationIds", "medication"]),
  ];
  for (const [url, body, key, field] of jobs) {
    try {
      const data = await postJson(fetchImpl, url, body);
      const id = data?.[field]?.id ?? data?.id;
      if (id != null) created[key].push(String(id));
    } catch {
      created.failed += 1;
    }
  }
  return created;
}

export function createdAnything(created) {
  return Object.entries(created || {}).some(([k, v]) => k !== "failed" && v.length > 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Recap: read back what THIS session created (real rows, filtered by the ids the creates returned)
// ---------------------------------------------------------------------------------------------------------------

async function getList(fetchImpl, url, key) {
  const res = await fetchImpl(url);
  if (!res?.ok) throw new Error(`read ${res?.status}`);
  const data = await res.json();
  return Array.isArray(data?.[key]) ? data[key] : [];
}

const pick = (rows, ids) => rows.filter((r) => ids.includes(String(r.id)));

/**
 * The recap, built only from rows read back from the server:
 *   { groups: [{ category, names[] }], doneCount, awaitingCount, historyCount, vetVisits[] }
 * Returns null when the read fails (the screen then shows no numbers rather than guessed ones).
 */
export async function loadRecap(created, { petId, fetchImpl = fetch, now = new Date() }) {
  if (!createdAnything(created)) return null;
  const q = `petId=${encodeURIComponent(petId)}`;
  const need = (key) => created[key].length > 0;
  try {
    const [routines, logs, visits, conditions, allergies, medications] = await Promise.all([
      need("routineIds") ? getList(fetchImpl, `/api/routines?${q}`, "routines") : [],
      need("medicalLogIds") ? getList(fetchImpl, `/api/health/medical-care-logs?${q}&limit=200`, "logs") : [],
      need("vetAppointmentIds") ? getList(fetchImpl, `/api/vet-appointments?${q}`, "appointments") : [],
      need("conditionIds") ? getList(fetchImpl, `/api/vet-record/conditions?${q}`, "conditions") : [],
      need("allergyIds") ? getList(fetchImpl, `/api/vet-record/allergies?${q}`, "allergies") : [],
      need("medicationIds") ? getList(fetchImpl, `/api/health/medications?${q}`, "medications") : [],
    ]);
    const today = getLocalPostDateString(now);
    const groups = [];
    let awaitingCount = 0;
    for (const r of pick(routines, created.routineIds)) {
      if (r.deleted_at) continue;
      if (r.routine_type === "feeding") {
        groups.push({ category: "food", names: (r.feeding_schedule || []).map((m) => m?.name || m?.time).filter(Boolean) });
      } else if (r.routine_type === "walk") {
        groups.push({ category: "walks", names: (r.walk_schedule || []).map((w) => w?.name || w?.time).filter(Boolean) });
      } else if (r.routine_type === "medical_care") {
        const items = r.medical_care_details?.medicalCareItems || [];
        const vaccines = items.filter((i) => i?.type === "vaccine");
        const preventives = items.filter((i) => i && i.type !== "vaccine");
        if (vaccines.length) groups.push({ category: "vaccines", names: vaccines.map((i) => i.name).filter(Boolean) });
        if (preventives.length) groups.push({ category: "preventives", names: preventives.map((i) => i.name).filter(Boolean) });
        awaitingCount += items.filter((i) => i?.nextDue && i.nextDue <= today).length;
      } else if (r.routine_type === "wellness_check") {
        const items = r.wellness_check_schedule || [];
        groups.push({ category: "checks", names: [], cadences: items.map((i) => i?.frequency).filter(Boolean) });
        awaitingCount += items.filter((i) => i?.dueImmediately && i?.startDate && i.startDate <= today).length;
      }
    }
    const myVisits = pick(visits, created.vetAppointmentIds);
    const upcomingVisits = myVisits.filter((v) => v.status !== "completed");
    const pastVisits = myVisits.filter((v) => v.status === "completed");
    if (upcomingVisits.length > 0) {
      groups.push({ category: "vet", names: upcomingVisits.map((v) => v.title).filter(Boolean) });
    }
    return {
      groups,
      doneCount: pick(logs, created.medicalLogIds).length + pastVisits.length,
      awaitingCount,
      historyCount:
        pick(conditions, created.conditionIds).length +
        pick(allergies, created.allergyIds).length +
        pick(medications, created.medicationIds).length,
    };
  } catch {
    return null;
  }
}
