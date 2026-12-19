// The review screen's rules, as plain functions: which fields each proposed item shows, what it still needs, whether it is
// ticked at first, and what can be saved. The server's rules (web utils/smartEntry/schema.js) are repeated here only for
// what the owner can edit; the add routes stay the authority.

import { decimalToInput, parseDistance, parseWeight, parseWholeNumber, WALK_MINUTES_MAX } from "@/utils/decimal";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { medicationTimes } from "@/utils/medicationFrequency";

// "once": one reminder on its day ("Única vez"), first because "la antirrábica en 6 meses" is one by default.
const REPEATS = ["once", "daily", "weekly", "biweekly", "monthly", "every_3_months", "every_6_months", "yearly"];
const MEDICATION_REPEATS = ["daily", "weekly", "biweekly", "monthly"];

export const CHOICES = {
  weight_unit: ["kg", "lbs"],
  log_kind: ["food", "walk", "poo", "pee", "vomit", "wellness"],
  routine_kind: ["feeding", "walk", "medication"],
  care_type: ["vaccine", "flea_tick", "deworming", "heartworm", "medication", "other"],
  treatment_type: ["flea_tick", "deworming", "heartworm", "other"],
  severity: ["Mild", "Moderate", "Severe"],
  status: ["active", "managed", "resolved"],
  repeat: REPEATS,
  appetite: ["low", "normal", "high"],
  usual: ["usual", "changed"],
};

// [field, editor, extra]. Editors: text | long | date | time | times | choice | weight | number | decimal.
const text = (key) => [key, "text"];
const long = (key) => [key, "long"];
const past = (key) => [key, "date", { past: true }];
const date = (key) => [key, "date"];
const choice = (key) => [key, "choice"];

// usual: the trackers' "Same as usual / Something changed" ("tampoco come mucho", "no está saliendo a correr").
const LOG_FIELDS = {
  food: [past("date"), choice("usual"), choice("appetite"), text("food_name"), text("amount"), long("notes")],
  walk: [past("date"), choice("usual"), ["time", "time"], ["duration_minutes", "number"], ["distance_km", "decimal"], long("notes")],
  poo: [past("date"), choice("usual"), long("notes")],
  pee: [past("date"), choice("usual"), long("notes")],
  vomit: [past("date"), ["episodes", "number"], long("notes")],
  wellness: [past("date"), choice("usual"), ["time", "time"], long("notes")],
};

// The longest period one Quick add can log day by day (the server's MAX_PERIOD_DAYS).
export const MAX_PERIOD_DAYS = 31;

// "Until" is shown only on an item that came with one (a period, or a course with an end); the owner can clear it.
const hasKey = (fields, key) => Object.prototype.hasOwnProperty.call(fields, key);
const until = (fields, key, editor) => (hasKey(fields, key) ? [editor] : []);

export function fieldsFor(type, fields = {}) {
  switch (type) {
    case "vaccination":
      return [text("name"), past("date_given"), date("expires_on"), text("clinic_name"), long("notes")];
    case "medication":
      return [
        text("name"),
        text("dose"),
        text("frequency"),
        text("prescribed_by"),
        date("start_date"),
        ...until(fields, "end_date", date("end_date")),
        long("notes"),
      ];
    case "preventive_treatment":
      return [text("product_name"), choice("treatment_type"), past("last_given"), date("next_due"), text("frequency"), long("notes")];
    case "vet_appointment":
      return [text("title"), date("appointment_date"), ["appointment_time", "time"], text("clinic"), text("veterinarian"), text("reason"), long("notes")];
    case "weight":
      return [["weight", "weight"], choice("weight_unit"), past("date"), long("notes")];
    case "health_log": {
      const [first, ...rest] = LOG_FIELDS[fields.log_kind] || [past("date"), long("notes")];
      return [choice("log_kind"), first, ...until(fields, "end_date", past("end_date")), ...rest];
    }
    case "routine":
      return [
        choice("routine_kind"),
        ["times", "times"],
        ...(fields.routine_kind === "medication" ? [text("name"), text("dose"), ...until(fields, "end_date", date("end_date"))] : []),
        long("notes"),
      ];
    case "reminder":
      return [
        text("title"),
        choice("care_type"),
        ["next_due", "date", { future: true }],
        ["repeat", "choice", { options: fields.care_type === "medication" ? MEDICATION_REPEATS : REPEATS }],
        ...(fields.care_type === "medication" ? [["times", "times"], ...until(fields, "end_date", date("end_date"))] : []),
      ];
    case "allergy":
      return [text("allergen"), choice("severity"), text("reaction"), past("diagnosed_date"), long("notes")];
    case "condition":
      return [text("condition"), choice("status"), past("diagnosed_date"), long("notes")];
    case "vet_note":
      return [long("note"), past("note_date"), text("vet_name")];
    case "reproductive_cycle":
      return [date("start_date"), long("notes")];
    default:
      return [];
  }
}

function requiredKeys(type, fields) {
  switch (type) {
    case "vaccination":
      return ["name", "date_given"];
    case "medication":
      return ["name"];
    case "preventive_treatment":
      return ["product_name", "last_given"];
    case "vet_appointment":
      return ["title", "appointment_date", "appointment_time"];
    case "weight":
      return ["weight", "weight_unit"];
    case "health_log":
      return ["log_kind"];
    case "routine":
      return ["routine_kind", "times", ...(fields.routine_kind === "medication" ? ["name"] : [])];
    case "reminder":
      return ["title", "care_type", "next_due", "repeat", ...(fields.care_type === "medication" ? ["times"] : [])];
    case "allergy":
      return ["allergen"];
    case "condition":
      return ["condition"];
    case "vet_note":
      return ["note", "note_date"];
    case "reproductive_cycle":
      return ["start_date"];
    default:
      return [];
  }
}

const isEmpty = (value) =>
  value === undefined || value === null || (Array.isArray(value) ? value.length === 0 || value.some((v) => !v) : String(value).trim() === "");

/** A typed value the add route could not take (only for what the owner can type freely). */
function isInvalid(key, value, fields) {
  if (isEmpty(value)) return false;
  if (key === "weight") {
    const parsed = parseWeight(String(value), fields.weight_unit || "kg");
    return !!parsed.invalid || !(parsed.value > 0);
  }
  if (key === "duration_minutes") return !!parseWholeNumber(value, { min: 1, max: WALK_MINUTES_MAX }).invalid;
  if (key === "episodes") return !!parseWholeNumber(value, { min: 1, max: 99 }).invalid;
  if (key === "distance_km") return !!parseDistance(value).invalid;
  return false;
}

// A dated (non-medication) Medical Care reminder rings at this hour, and the generator repeats it BOTH ways from its date.
export const REMINDER_HOUR = 9;
const STEP = { daily: [0, 1], weekly: [0, 7], biweekly: [0, 14], monthly: [1, 0], every_3_months: [3, 0], every_6_months: [6, 0], yearly: [12, 0] };

/** "YYYY-MM-DD" moved by whole months (clamped to the month's end) and days. */
export function shiftDay(day, months = 0, days = 0) {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  return getLocalPostDateString(new Date(y, m - 1 + months, Math.min(d, last) + days));
}

/** The first day a dated reminder can still ring: today before 9:00, otherwise tomorrow. */
export function firstRingDay(now = new Date()) {
  const today = getLocalPostDateString(now);
  return now.getHours() < REMINDER_HOUR ? today : shiftDay(today, 0, 1);
}

/**
 * Why a reminder's first date would not behave as shown, or null:
 *   "too_soon" its 9:00 has passed, so nothing would ring until the following repeat;
 *   "too_far"  more than one repeat ahead, so it would also ring before that date.
 * A medication reminder is a dose course that starts on its date: neither applies.
 */
export function reminderDateProblem(draft, now = new Date()) {
  const { next_due: first, repeat, care_type: care } = draft.fields;
  if (draft.type !== "reminder" || care === "medication" || isEmpty(first)) return null;
  if (first < firstRingDay(now)) return "too_soon";
  const step = STEP[repeat];
  if (!step) return null;
  const latest = shiftDay(getLocalPostDateString(now), step[0], step[1]);
  return first > latest ? "too_far" : null;
}

/** The days a period log covers, "YYYY-MM-DD" each, first to last; [date] when it is not a period. */
export function periodDays(fields) {
  // Days the owner picked in the follow-up ("el martes y el jueves"): those days only.
  if (Array.isArray(fields.days) && fields.days.length) return [...fields.days].sort().slice(0, MAX_PERIOD_DAYS);
  if (isEmpty(fields.date)) return [];
  if (isEmpty(fields.end_date)) return [fields.date];
  const days = [];
  for (let day = fields.date; day <= fields.end_date && days.length <= MAX_PERIOD_DAYS; day = shiftDay(day, 0, 1)) days.push(day);
  return days;
}

/** "Until" that cannot be saved: before the start, after today (for a log), or a period longer than MAX_PERIOD_DAYS. */
function badEnd(draft, now) {
  const { date: start, end_date: end, start_date: courseStart, next_due: due } = draft.fields;
  if (isEmpty(end)) return false;
  if (draft.type === "health_log") {
    if (isEmpty(start) || end < start || end > getLocalPostDateString(now)) return true;
    return periodDays(draft.fields).length > MAX_PERIOD_DAYS;
  }
  const from = draft.type === "reminder" ? due : draft.type === "medication" ? courseStart : null;
  return !isEmpty(from) && end < from;
}

/** A period whose days the owner has not picked yet (the server asked "which days?"). */
export function needsDays(draft) {
  if (!draft.askDays || draft.type !== "health_log" || isEmpty(draft.fields.end_date)) return false;
  return !(Array.isArray(draft.fields.days) && draft.fields.days.length > 0);
}

/** Field keys that still stop this item from being saved: required and empty, or typed and unusable. */
export function missingFields(draft, now = new Date()) {
  const required = requiredKeys(draft.type, draft.fields);
  const shown = fieldsFor(draft.type, draft.fields).map(([key]) => key);
  return [
    ...(draft.petRequired && !draft.petId ? ["pet"] : []),
    ...(badEnd(draft, now) ? ["end_date"] : []),
    // "Esta semana Mango corrió": the period is known, the days are not; the follow-up asks which.
    ...(needsDays(draft) ? ["days"] : []),
    // "En 6 meses" gave the day, not how often: the owner says whether it repeats (or is a single dose).
    ...(draft.confirmRepeat && !draft.repeatConfirmed ? ["repeat"] : []),
    ...required.filter((key) => isEmpty(draft.fields[key])),
    ...shown.filter((key) => isInvalid(key, draft.fields[key], draft.fields)),
    ...(reminderDateProblem(draft, now) ? ["next_due"] : []),
  ];
}

export const isSupported = (draft) => draft.type !== "unsupported";
export const isSavable = (draft) => isSupported(draft) && missingFields(draft).length === 0;

/**
 * True when saving would date this record today although the owner said another day. Every health log can now be dated
 * (loggedAt); only a weight's add route still stores "now".
 */
export function datedTodayInstead(draft, today) {
  return draft.type === "weight" && !isEmpty(draft.fields.date) && draft.fields.date !== today;
}

/** The record already on file that this item repeats (server's duplicates.js), or undefined. */
function readDuplicate(value) {
  if (!value || typeof value !== "object" || value.record_id == null) return undefined;
  return {
    recordId: value.record_id,
    name: typeof value.name === "string" ? value.name : "",
    date: typeof value.date === "string" ? value.date : null,
    by: typeof value.by === "string" ? value.by : null,
    byYou: value.by_you === true,
    canUpdate: value.can_update === true,
  };
}

function initiallySelected(draft, today) {
  if (!isSupported(draft) || datedTodayInstead(draft, today)) return false;
  if (draft.petRequired && !draft.petId) return false;
  // A typical-interval suggestion is the app's idea, not the owner's: they opt in.
  if (draft.suggested && draft.basis !== "owner_said") return false;
  // Already on file ("Ana ya cargó la antirrábica"): the owner decides first, in the follow-up.
  if (draft.duplicate) return false;
  return draft.confidence === "high";
}

/**
 * Server items → editable drafts.
 *   petIds: the pets the owner was talking about. With more than one, each draft needs its pet (the server's pet_id, or
 *   the owner's pick); with one, every draft is about it.
 */
export function toDrafts(items, today, { petIds = [] } = {}) {
  const several = petIds.length > 1;
  const drafts = (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item.id === "string" && typeof item.type === "string")
    .map((item) => {
      const fields = { ...(item.fields || {}) };
      // Numbers become text fields, written the way this person types them (two decimals, as the database keeps).
      for (const key of ["weight", "distance_km"]) {
        if (typeof fields[key] === "number") fields[key] = decimalToInput(Math.round(fields[key] * 100) / 100);
      }
      for (const key of ["duration_minutes", "episodes"]) {
        if (typeof fields[key] === "number") fields[key] = String(fields[key]);
      }
      const draft = {
        id: item.id,
        type: item.type,
        fields,
        quote: item.source_quote || "",
        confidence: item.confidence,
        suggested: item.suggested === true,
        basis: item.basis,
        hint: typeof item.hint === "string" ? item.hint : undefined,
        linkedTo: item.linked_to,
        askDays: item.ask_days === true,
        offer: item.offer === "book_vet" ? "book_vet" : undefined,
        confirmRepeat: item.confirm_repeat === true,
        duplicate: readDuplicate(item.duplicate),
        petId: several ? (petIds.includes(item.pet_id) ? item.pet_id : null) : (petIds[0] ?? null),
        petRequired: several,
      };
      return { ...draft, selected: initiallySelected(draft, today) };
    });
  return withDoseReminders(drafts, today);
}

/**
 * A medication said with a clear daily frequency ("cada 12 horas") always comes with its dose reminder, ticked like the
 * server's own suggestion. The server adds it (normalize.js fillSchedule); this is the app's guard for an answer that
 * still has none (an older server, a draft restored from history), so a saved medication never silently has no
 * reminder (Tats, 2026-12-12). Nothing is added when the owner's text already has a medication reminder or routine.
 */
function withDoseReminders(drafts, today) {
  const covered = (med) =>
    drafts.some(
      (d) =>
        d.linkedTo === med.id ||
        (d.type === "reminder" && d.fields.care_type === "medication") ||
        (d.type === "routine" && d.fields.routine_kind === "medication"),
    );
  const out = [];
  for (const draft of drafts) {
    out.push(draft);
    if (draft.type !== "medication" || covered(draft)) continue;
    const times = medicationTimes(draft.fields.frequency);
    if (!times) continue;
    const f = draft.fields;
    if (!isEmpty(f.end_date) && f.end_date < today) continue;
    const reminder = {
      id: `${draft.id}-dose`,
      type: "reminder",
      fields: {
        ...(isEmpty(f.name) ? {} : { title: f.name }),
        care_type: "medication",
        next_due: !isEmpty(f.start_date) && f.start_date > today ? f.start_date : today,
        repeat: "daily",
        times,
        ...(isEmpty(f.end_date) ? {} : { end_date: f.end_date }),
      },
      quote: draft.quote,
      confidence: draft.confidence,
      suggested: true,
      basis: "owner_said",
      linkedTo: draft.id,
      petId: draft.petId,
      petRequired: draft.petRequired,
    };
    out.push({ ...reminder, selected: initiallySelected(reminder, today) && !!draft.selected });
  }
  return out;
}

/** What "Save" would send: ticked, complete and not saved yet. */
export function itemsToSave(drafts, savedIds) {
  return drafts.filter((d) => d.selected && isSavable(d) && !savedIds.has(d.id));
}
