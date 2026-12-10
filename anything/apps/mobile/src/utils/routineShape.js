// Stored routine data is JSONB and has not always been written by today's forms: one production wellness
// routine keeps its items as a schedule OBJECT ({ day, time, frequency }) instead of a list (QA 2026-12-04,
// F-10 / #943). Every reader of a routine's list fields goes through these helpers so a malformed row
// renders as "no items" instead of crashing the screen or stopping the reminders of every other routine.
// Nothing here writes back: the stored row is left exactly as it is.
//
// That production wellness row (Mango's, routine 37: { day: "sun", time: "10:00", frequency: "weekly" }) is the
// schedule of ONE check, written by an early wellness form before checks were a list. Reading it as "no items" left
// a "Wellness check · 1 routine" section that opened to nothing (TestFlight 1.0.7). It now reads as the single
// General check it describes, so it shows, can be edited (Save writes it back as a proper list) and reminds again.

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// A list of schedule items (meals, walks, wellness/medical items, photo schedules): only plain objects survive.
// A string (e.g. a double-encoded JSON list) is NOT parsed: it reads as empty, like any other non-list.
export function asItemList(v) {
  return Array.isArray(v) ? v.filter(isPlainObject) : [];
}

// "HH:MM" times: only non-empty strings survive.
export function asTimeList(v) {
  if (typeof v === "string" && /^\d{1,2}:\d{2}/.test(v)) return [v];
  return Array.isArray(v) ? v.filter((t) => typeof t === "string" && t.trim() !== "") : [];
}

// Weekday indexes 0..6 (numbers or numeric strings).
export function asDayList(v) {
  if (!Array.isArray(v)) return [];
  return v
    .map((d) => (typeof d === "string" && d.trim() !== "" ? Number(d) : d))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
}

const ITEM_LIST_FIELDS = ["meals", "walks", "wellnessCheckItems", "medicalCareItems"];

// Monday = 0 … Sunday = 6, the same index as DAYS_OF_WEEK in routinesData (not imported: that module imports this one).
const DAY_INDEX = {
  mon: 0, monday: 0, tue: 1, tuesday: 1, wed: 2, wednesday: 2, thu: 3, thursday: 3,
  fri: 4, friday: 4, sat: 5, saturday: 5, sun: 6, sunday: 6,
};
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;

function toDayIndex(day) {
  if (typeof day === "string") {
    const key = day.trim().toLowerCase();
    if (key in DAY_INDEX) return DAY_INDEX[key];
    if (/^[0-6]$/.test(key)) return Number(key);
    return null;
  }
  return Number.isInteger(day) && day >= 0 && day <= 6 ? day : null;
}

/**
 * The legacy single-schedule wellness value ({ day, time, frequency }) → a one-item list holding that General check,
 * or null when the value is not that shape (anything else still reads as "no items"). The id is stable per routine
 * so reminder ids and dismissals do not churn between loads.
 */
export function legacyWellnessScheduleToItems(value, routineId) {
  if (!isPlainObject(value)) return null;
  const time = typeof value.time === "string" ? value.time.trim() : "";
  const frequency = typeof value.frequency === "string" ? value.frequency.trim() : "";
  if (!TIME_RE.test(time) || frequency === "") return null;
  const day = toDayIndex(value.day);
  return [
    {
      id: `wellness_general_legacy_${routineId ?? "0"}`,
      checkType: "general",
      frequency,
      preferredTime: time.padStart(5, "0"),
      preferredDay: day ?? 6,
      days: day == null ? [] : [day],
      reminderEnabled: true,
      timeSensitive: false,
      notes: "",
    },
  ];
}

// The routine with every list field in a shape readers can iterate. Fields that are absent stay absent
// (readers distinguish "no schedule" from "empty schedule"); `photoCheckSchedule` keeps null.
export function normalizeRoutineShape(routine) {
  if (!isPlainObject(routine)) return routine;
  let out = routine;
  const set = (key, value) => {
    if (out === routine) out = { ...routine };
    out[key] = value;
  };
  if (isPlainObject(routine.wellnessCheckItems)) {
    const legacy = legacyWellnessScheduleToItems(routine.wellnessCheckItems, routine.id);
    if (legacy) set("wellnessCheckItems", legacy);
  }
  for (const key of ITEM_LIST_FIELDS) {
    if (out[key] !== routine[key]) continue; // already converted above
    if (routine[key] != null && !isCleanItemList(routine[key])) set(key, asItemList(routine[key]));
  }
  if (Array.isArray(out.wellnessCheckItems) && out.wellnessCheckItems.some(needsWellnessAliases)) {
    set("wellnessCheckItems", out.wellnessCheckItems.map(withWellnessAliases));
  }
  if (routine.photoCheckSchedule != null && !isCleanItemList(routine.photoCheckSchedule)) {
    const list = asItemList(routine.photoCheckSchedule);
    set("photoCheckSchedule", list.length > 0 ? list : null);
  }
  if (routine.times != null && !isCleanList(routine.times, (t) => typeof t === "string" && t.trim() !== "")) {
    set("times", asTimeList(routine.times));
  }
  if (routine.days != null && !isCleanList(routine.days, (d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
    set("days", asDayList(routine.days));
  }
  return out;
}

// The Wellness Check form SAVES a check's own name as `name` and its weight unit as `unit`, but every reader (card,
// schedule summary, reminder title, and the form when it reopens) reads `customName` / `weightUnit`. A custom check
// ("Uñas") showed as "Custom check" everywhere, reopened with an empty name that Save then refused, and a kg weight
// check reopened as lbs. Both stored spellings are read; nothing is written back (the form's next save keeps `name`).
function needsWellnessAliases(item) {
  return (
    isPlainObject(item) &&
    ((!item.customName && typeof item.name === "string" && item.name.trim() !== "") ||
      (!item.weightUnit && typeof item.unit === "string" && item.unit.trim() !== ""))
  );
}

function withWellnessAliases(item) {
  if (!needsWellnessAliases(item)) return item;
  const out = { ...item };
  if (!item.customName && typeof item.name === "string" && item.name.trim() !== "") out.customName = item.name;
  if (!item.weightUnit && typeof item.unit === "string" && item.unit.trim() !== "") out.weightUnit = item.unit;
  return out;
}

function isCleanList(value, ok) {
  return Array.isArray(value) && value.every(ok);
}

function isCleanItemList(value) {
  return isCleanList(value, isPlainObject);
}

// Would RoutineCard render nothing for this routine? A routine whose every item is gone or switched off has no card,
// so the Routines list must not count it or show a category section for it (a "· 1 routine" section that opens empty).
export function isRoutineEmpty(rawRoutine) {
  const routine = normalizeRoutineShape(rawRoutine);
  if (!isPlainObject(routine)) return true;
  const active = (list) => asItemList(list).filter((item) => item.reminderEnabled !== false);
  switch (routine.type) {
    case "walk":
      return active(routine.walks).length === 0;
    case "feeding":
      return active(routine.meals).length === 0;
    case "wellness_check":
      return active(routine.wellnessCheckItems).length === 0;
    case "photo_check": {
      const schedules = Array.isArray(routine.photoCheckSchedule)
        ? routine.photoCheckSchedule
        : routine.bodyArea
          ? [{ bodyArea: routine.bodyArea, reminderEnabled: routine.notificationEnabled }]
          : [];
      return active(schedules).length === 0;
    }
    default:
      return false;
  }
}
