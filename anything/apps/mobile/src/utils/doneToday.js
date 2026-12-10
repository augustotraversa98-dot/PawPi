// "Done today" on Health > Today (TestFlight 1.0.7 feedback, item 2.2): after a dose is marked given ("all good"), the
// owner may notice something later ("he threw up 10 minutes after"). Today lists the doses already logged today, each
// with an "Add a note" button, so that note has an obvious home. Built from the medical-care logs the Today screen
// already reads (useTodayReminders), so it survives a restart and shows what other family members logged too.
//
// A note added after the fact is its own medical-care log (status FOLLOW_UP_STATUS) for the same dose: same routine,
// item and given_at as the dose. A caregiver may only INSERT logs (0139), so a note never edits the original row.

import { toDateStr } from "./wellnessLog";

export const FOLLOW_UP_STATUS = "follow_up";
const DOSE_STATUSES = new Set(["given", "completed", "issue_reported"]);

const doseKey = (log) => {
  const t = new Date(log?.given_at ?? NaN).getTime();
  return `${log?.routine_id ?? ""}:${log?.medical_care_item_id ?? ""}:${Number.isNaN(t) ? log?.id : t}`;
};

/**
 * Pure: the doses logged today (local day of `now`) for one dog, newest first. Each entry is
 *   { key, log, title, givenAt, status, notes: [{ id, followUp, text, reaction, at }] }  (id: the log the note lives on)
 * where `notes` are the dose's own note (issue reported with it) plus every follow-up note added later, oldest first.
 * A follow-up whose dose is not in the list (logged on another day) is left out.
 */
export function buildDoneToday(logs, { petId, now = new Date() } = {}) {
  const today = toDateStr(now instanceof Date ? now : new Date(now));
  const pid = petId == null ? null : String(petId);
  const doses = new Map();
  const followUps = [];
  for (const log of logs || []) {
    if (!log || (pid != null && String(log.pet_id) !== pid)) continue;
    if (toDateStr(log.given_at) !== today) continue;
    if (log.status === FOLLOW_UP_STATUS) {
      followUps.push(log);
      continue;
    }
    if (!DOSE_STATUSES.has(log.status)) continue;
    const key = doseKey(log);
    if (!doses.has(key)) {
      doses.set(key, {
        key,
        log,
        title: log.name || "",
        givenAt: log.given_at,
        status: log.status,
        notes: [],
      });
    }
    const entry = doses.get(key);
    if (log.notes || log.status === "issue_reported") {
      entry.notes.push({
        id: log.id ?? null,
        followUp: false,
        text: log.notes || "",
        reaction: log.reaction_or_issue?.reaction ?? null,
        at: log.created_at ?? log.given_at,
      });
    }
  }
  for (const log of followUps) {
    const entry = doses.get(doseKey(log));
    if (!entry) continue;
    entry.notes.push({
      id: log.id ?? null,
      followUp: true,
      text: log.notes || "",
      reaction: log.reaction_or_issue?.reaction ?? null,
      at: log.created_at ?? log.given_at,
    });
  }
  const list = [...doses.values()];
  for (const entry of list) entry.notes.sort((a, b) => new Date(a.at) - new Date(b.at));
  list.sort((a, b) => new Date(b.givenAt) - new Date(a.givenAt));
  return list;
}

/** Pure: the reminder-shaped dose a follow-up note is saved against (buildMedicalCareLogPayload reads these fields). */
export function doseAsReminder(entry) {
  const log = entry?.log;
  if (!log) return null;
  return {
    id: `dose_${entry.key}`,
    petId: log.pet_id,
    routineId: log.routine_id ?? null,
    medicalCareItemId: log.medical_care_item_id ?? null,
    careType: log.care_type ?? null,
    title: log.name || "",
    dose: log.dose ?? null,
    scheduledAt: log.given_at,
    type: "medical_care",
    // The notes already saved for this dose, oldest first: "Add a note" shows them, so a note is never typed twice.
    savedNotes: Array.isArray(entry.notes) ? entry.notes : [],
  };
}

/** Pure: the POST body of a follow-up note for a dose (a new medical-care log; the dose itself is never edited). */
export function buildFollowUpPayload(dose, { notes, reaction } = {}) {
  return {
    petId: dose.petId,
    routineId: dose.routineId ?? null,
    medicalCareItemId: dose.medicalCareItemId ?? null,
    careType: dose.careType ?? null,
    name: dose.title,
    dose: dose.dose ?? null,
    givenAt: dose.scheduledAt ?? new Date().toISOString(),
    status: FOLLOW_UP_STATUS,
    notes: typeof notes === "string" && notes.trim() ? notes.trim() : null,
    reactionOrIssue: { followUp: true, reaction: reaction === "yes" ? "yes" : "no" },
  };
}

/**
 * Pure: the dose a note sheet is open for, with its saved notes as they are NOW (after an edit or a delete the list must
 * follow the logs, not the copy taken when the sheet opened). Matched by doseAsReminder's id, else routine + item + time.
 */
export function withLiveNotes(doneToday, dose) {
  if (!dose) return dose;
  const at = new Date(dose.scheduledAt ?? NaN).getTime();
  const entry = (doneToday || []).find(
    (d) =>
      `dose_${d.key}` === String(dose.id) ||
      (dose.routineId != null &&
        String(d.log?.routine_id) === String(dose.routineId) &&
        String(d.log?.medical_care_item_id ?? "") === String(dose.medicalCareItemId ?? "") &&
        new Date(d.givenAt).getTime() === at),
  );
  return entry ? { ...dose, savedNotes: entry.notes } : dose;
}
