// Meals and walks in "Done today" on Health > Today (Tats, Dec 2026: Today showed the heartworm dose with "Agregar nota",
// but not the dinner or the walk, so there was no place to write "he left half" or "he pulled a lot" after the fact).
// Built from the food and walk logs the household already wrote (any of them: the Today quick log, the walk timer, Track),
// so a meal logged by another family member shows too.
//
// A meal or walk has one note: its own `notes` column. "Agregar nota" writes it, "Editar" changes it, "Eliminar" clears
// it (PATCH /api/health/{food,walk}-logs?id=); the meal or walk itself stays.

import { toDateStr } from "./wellnessLog";

export const CARE_KINDS = { FOOD: "food", WALK: "walk" };

// Written as data by older builds on every Today quick log (an English UI string, not something the person typed):
// never shown as a note.
const LEGACY_AUTO_NOTES = new Set(["Logged as usual"]);

export const MEAL_TYPE_KEYS = new Set(["breakfast", "lunch", "dinner", "snack", "treat"]);

/** Pure: the note a person wrote on a meal / walk log, or null. */
export function careNoteText(log) {
  const text = typeof log?.notes === "string" ? log.notes.trim() : "";
  if (!text || LEGACY_AUTO_NOTES.has(text)) return null;
  return text;
}

const foodTime = (log) => log?.logged_at ?? log?.created_at ?? null;
const walkTime = (log) => log?.start_time ?? log?.created_at ?? null;

function foodEntry(log) {
  return {
    key: `food:${log.id}`,
    kind: CARE_KINDS.FOOD,
    id: log.id,
    log,
    // A meal from a routine carries the routine's name ("Cena"); one from Track carries a key ("dinner").
    mealType: log.meal_type || null,
    at: foodTime(log),
    note: careNoteText(log),
  };
}

function walkEntry(log) {
  return {
    key: `walk:${log.id}`,
    kind: CARE_KINDS.WALK,
    id: log.id,
    log,
    durationMinutes: Number.isFinite(Number(log.duration_minutes)) && Number(log.duration_minutes) > 0
      ? Number(log.duration_minutes)
      : null,
    at: walkTime(log),
    note: careNoteText(log),
  };
}

const isMeal = (log) => log && log.id != null && log.meal_type !== "water";
const forPet = (pid) => (log) => pid == null || String(log.pet_id) === pid;

/**
 * Pure: the meals and walks logged today (local day of `now`) for one dog, newest first. Water is not a meal.
 *   [{ key, kind: 'food'|'walk', id, log, at, note, mealType?, durationMinutes? }]
 */
export function buildDoneTodayCare(foodLogs, walkLogs, { petId, now = new Date() } = {}) {
  const today = toDateStr(now instanceof Date ? now : new Date(now));
  const pid = petId == null ? null : String(petId);
  const list = [
    ...(foodLogs || []).filter(isMeal).filter(forPet(pid)).filter((l) => toDateStr(foodTime(l)) === today).map(foodEntry),
    ...(walkLogs || [])
      .filter((l) => l && l.id != null)
      .filter(forPet(pid))
      .filter((l) => toDateStr(walkTime(l)) === today)
      .map(walkEntry),
  ];
  list.sort((a, b) => new Date(b.at) - new Date(a.at));
  return list;
}

/**
 * Pure: the history shown under a meal / walk's note: the same meal (same meal type, case-insensitive) or every walk,
 * on earlier entries that carry a note, newest first, at most `limit`. The entry itself is left out (its note is above).
 */
export function careNoteHistory(entry, foodLogs, walkLogs, { petId, limit = 10 } = {}) {
  if (!entry) return [];
  const pid = petId == null ? null : String(petId);
  let list;
  if (entry.kind === CARE_KINDS.FOOD) {
    const type = String(entry.mealType ?? "").trim().toLowerCase();
    list = (foodLogs || [])
      .filter(isMeal)
      .filter(forPet(pid))
      .filter((l) => String(l.meal_type ?? "").trim().toLowerCase() === type)
      .map(foodEntry);
  } else {
    list = (walkLogs || []).filter((l) => l && l.id != null).filter(forPet(pid)).map(walkEntry);
  }
  return list
    .filter((e) => e.note && String(e.id) !== String(entry.id))
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, limit);
}

/** Pure: the entry a note sheet is open for, as the logs say NOW (after a save the sheet follows the logs). */
export function withLiveCareNote(doneTodayCare, entry) {
  if (!entry) return entry;
  return (doneTodayCare || []).find((e) => e.key === entry.key) ?? entry;
}

/** Pure: POST body for /api/health/walk-logs when a walk reminder is marked done in Today (no timer). */
export function buildQuickWalkLogPayload(reminder, { now = new Date() } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const scheduled = reminder?.scheduledAt ? new Date(reminder.scheduledAt).getTime() : NaN;
  // A walk marked done before its time happened now; an overdue one at its scheduled time (same day as the reminder).
  const startMs = Number.isFinite(scheduled) && scheduled <= nowMs ? scheduled : nowMs;
  const minutes = Number(reminder?.walkDuration ?? reminder?.relatedWalk?.durationMinutes);
  return {
    petId: reminder?.petId,
    startTime: new Date(startMs).toISOString(),
    durationMinutes: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : null,
    pace: reminder?.walkPace ?? reminder?.relatedWalk?.pace ?? null,
    notes: null,
    source: "manual",
  };
}
