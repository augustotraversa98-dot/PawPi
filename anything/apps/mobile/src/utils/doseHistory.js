// Routine meds in the medical record (Registrar > Historia clínica > Medicación y cuidados, the Vet Record
// Medications tab and the vet summary). A med the owner set up as a ROUTINE (ibuprofen, amoxicillin, flea & tick…)
// lives in routines.medical_care_details.medicalCareItems, not in pet_medications, so the record never listed it.
//
// Nothing is copied: the list is read from the routine, and the history of each item from the records Today
// already writes —
//   • health_medical_care_logs: a dose (given / completed / issue_reported) and every note added after it
//     (status FOLLOW_UP_STATUS, same routine, item and given_at as the dose — see utils/doneToday.js);
//   • reminder_dismissals: a skipped dose (instance_key `reminder_<routineId>_<itemId>_<date>[_idx]`).
// A dismissal for an instance that also has a dose log is not a skip (the dose was given).

import { FOLLOW_UP_STATUS } from "./doneToday";
import { toDateStr } from "./wellnessLog";

// Vaccines have their own history (pet_vaccinations, written through from the vaccine log), so they are not listed here.
const EXCLUDED_TYPES = new Set(["vaccine"]);
const DOSE_STATUSES = new Set(["given", "completed", "issue_reported"]);

const asObject = (v) => {
  if (v && typeof v === "object") return v;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) || {};
    } catch {
      return {};
    }
  }
  return {};
};

/**
 * Pure: the care items of a pet's medical-care routines that belong in the medication record, one per item.
 * Each: { key, routineId, itemId, name, type, dose, frequency, times, startDate, endDate, active }.
 * Deleted routines are left out (the API already drops them); paused ones stay, marked active: false.
 */
export function routineCareItems(routines, { petId } = {}) {
  const pid = petId == null ? null : String(petId);
  const out = [];
  const seen = new Set();
  for (const r of routines || []) {
    if (!r || r.deleted_at) continue;
    const type = r.routine_type ?? r.type;
    if (type !== "medical_care") continue;
    if (pid != null && r.pet_id != null && String(r.pet_id) !== pid) continue;
    const details = asObject(r.medical_care_details ?? r.medicalCareDetails);
    const items = Array.isArray(details.medicalCareItems)
      ? details.medicalCareItems
      : Array.isArray(r.medicalCareItems)
        ? r.medicalCareItems
        : [];
    for (const item of items) {
      if (!item || item.id == null || EXCLUDED_TYPES.has(item.type)) continue;
      const name = (item.name || item.productName || "").trim();
      if (!name) continue;
      const key = `${r.id}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        routineId: r.id,
        itemId: String(item.id),
        name,
        type: item.type || "other",
        dose: item.dose || null,
        frequency: item.frequency || null,
        times: Array.isArray(item.times) ? item.times : [],
        startDate: item.startDate || null,
        endDate: item.endDate || null,
        active: r.is_active !== false && r.isActive !== false,
      });
    }
  }
  return out;
}

const sameItem = (log, routineId, itemId) =>
  String(log?.routine_id ?? "") === String(routineId) &&
  String(log?.medical_care_item_id ?? "") === String(itemId);

const doseKey = (log) => {
  const t = new Date(log?.given_at ?? NaN).getTime();
  return Number.isNaN(t) ? `id:${log?.id}` : `t:${t}`;
};

const noteOf = (log) => ({
  id: log.id ?? null,
  text: log.notes || "",
  reaction: asObject(log.reaction_or_issue).reaction ?? null,
  at: log.created_at ?? log.given_at,
  followUp: log.status === FOLLOW_UP_STATUS,
});

/** Pure: the instance keys of this item's skips — `reminder_<routineId>_<itemId>_<date>` (+ `_<idx>`), never `::early`. */
export function isItemDismissal(dismissal, routineId, itemId) {
  const key = dismissal?.instance_key;
  if (typeof key !== "string" || key.endsWith("::early")) return false;
  return key.startsWith(`reminder_${routineId}_${itemId}_`);
}

/**
 * Pure: the full dose history of one routine item, newest first.
 *   entries: [{ key, at, status: "given"|"completed"|"issue_reported"|"skipped", dose, loggedBy, notes: [...] }]
 *   counts:  { given, skipped, issues, notes }
 *   lastGivenAt: ISO of the latest given/completed/issue dose, or null
 * Each note is { id, text, reaction, at, followUp } — the dose's own note first, then follow-ups oldest first.
 * A follow-up whose dose is not in the history (deleted, or older than what was loaded) stands as its own entry
 * dated at its given_at, so a note is never silently hidden.
 */
export function buildDoseHistory(logs, dismissals, { routineId, itemId } = {}) {
  const doses = new Map();
  const followUps = [];
  for (const log of logs || []) {
    if (!log || log.deleted_at || !sameItem(log, routineId, itemId)) continue;
    if (log.status === FOLLOW_UP_STATUS) {
      followUps.push(log);
      continue;
    }
    if (!DOSE_STATUSES.has(log.status)) continue;
    const key = doseKey(log);
    if (!doses.has(key)) {
      doses.set(key, {
        key,
        at: log.given_at,
        status: log.status,
        dose: log.dose || null,
        loggedBy: log.logged_by_name ?? null,
        notes: [],
      });
    }
    const entry = doses.get(key);
    // Two rows for the same dose (two family members tapped "given"): an issue wins over a plain given.
    if (log.status === "issue_reported") entry.status = "issue_reported";
    if (log.notes || log.status === "issue_reported") entry.notes.push(noteOf(log));
  }
  for (const log of followUps) {
    const key = doseKey(log);
    let entry = doses.get(key);
    if (!entry) {
      entry = { key, at: log.given_at, status: "note_only", dose: log.dose || null, loggedBy: null, notes: [] };
      doses.set(key, entry);
    }
    entry.notes.push(noteOf(log));
  }

  // Days that already have a dose: a dismissal on those days was a "done" mark, not a skip.
  const doseDays = new Set(
    [...doses.values()].filter((e) => e.status !== "note_only").map((e) => toDateStr(e.at)),
  );
  const skips = new Map();
  for (const d of dismissals || []) {
    if (!isItemDismissal(d, routineId, itemId)) continue;
    const sd = d.scheduled_date;
    const day =
      (typeof sd === "string" ? sd.slice(0, 10) : null) ||
      (sd instanceof Date && !Number.isNaN(sd.getTime()) ? sd.toISOString().slice(0, 10) : null) ||
      toDateStr(d.dismissed_at);
    if (!day || doseDays.has(day) || skips.has(d.instance_key)) continue;
    skips.set(d.instance_key, {
      key: `skip:${d.instance_key}`,
      at: `${day}T12:00:00`,
      day,
      status: "skipped",
      dose: null,
      loggedBy: null,
      notes: [],
    });
  }

  const entries = [...doses.values(), ...skips.values()];
  for (const e of entries) e.notes.sort((a, b) => new Date(a.at) - new Date(b.at));
  entries.sort((a, b) => new Date(b.at) - new Date(a.at));

  const given = entries.filter((e) => DOSE_STATUSES.has(e.status));
  return {
    entries,
    counts: {
      given: given.length,
      skipped: skips.size,
      issues: entries.filter((e) => e.status === "issue_reported").length,
      notes: entries.reduce((s, e) => s + e.notes.filter((n) => n.text).length, 0),
    },
    lastGivenAt: given.length ? given[0].at : null,
  };
}
