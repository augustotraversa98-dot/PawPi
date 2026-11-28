// The review screen's rules, as plain functions: which fields each proposed item shows, what it still needs, whether it is
// ticked at first, and what can be saved. The server's rules (web utils/smartEntry/schema.js) are repeated here only for
// what the owner can edit; the add routes stay the authority.

import { decimalToInput, parseDistance, parseWeight, parseWholeNumber, WALK_MINUTES_MAX } from "@/utils/decimal";

const REPEATS = ["daily", "weekly", "biweekly", "monthly", "every_3_months", "every_6_months", "yearly"];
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
};

// [field, editor, extra]. Editors: text | long | date | time | times | choice | weight | number | decimal.
const text = (key) => [key, "text"];
const long = (key) => [key, "long"];
const past = (key) => [key, "date", { past: true }];
const date = (key) => [key, "date"];
const choice = (key) => [key, "choice"];

const LOG_FIELDS = {
  food: [past("date"), text("food_name"), text("amount"), long("notes")],
  walk: [past("date"), ["time", "time"], ["duration_minutes", "number"], ["distance_km", "decimal"], long("notes")],
  poo: [past("date"), long("notes")],
  pee: [past("date"), long("notes")],
  vomit: [past("date"), ["episodes", "number"], long("notes")],
  wellness: [past("date"), ["time", "time"], long("notes")],
};

export function fieldsFor(type, fields = {}) {
  switch (type) {
    case "vaccination":
      return [text("name"), past("date_given"), date("expires_on"), text("clinic_name"), long("notes")];
    case "medication":
      return [text("name"), text("dose"), text("frequency"), text("prescribed_by"), date("start_date"), long("notes")];
    case "preventive_treatment":
      return [text("product_name"), choice("treatment_type"), past("last_given"), date("next_due"), text("frequency"), long("notes")];
    case "vet_appointment":
      return [text("title"), date("appointment_date"), ["appointment_time", "time"], text("clinic"), text("veterinarian"), text("reason"), long("notes")];
    case "weight":
      return [["weight", "weight"], choice("weight_unit"), past("date"), long("notes")];
    case "health_log":
      return [choice("log_kind"), ...(LOG_FIELDS[fields.log_kind] || [past("date"), long("notes")])];
    case "routine":
      return [
        choice("routine_kind"),
        ["times", "times"],
        ...(fields.routine_kind === "medication" ? [text("name"), text("dose")] : []),
        long("notes"),
      ];
    case "reminder":
      return [
        text("title"),
        choice("care_type"),
        ["next_due", "date", { future: true }],
        ["repeat", "choice", { options: fields.care_type === "medication" ? MEDICATION_REPEATS : REPEATS }],
        ...(fields.care_type === "medication" ? [["times", "times"]] : []),
      ];
    case "allergy":
      return [text("allergen"), choice("severity"), text("reaction"), past("diagnosed_date"), long("notes")];
    case "condition":
      return [text("condition"), choice("status"), past("diagnosed_date"), long("notes")];
    case "vet_note":
      return [long("note"), past("note_date"), text("vet_name")];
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

/** Field keys that still stop this item from being saved: required and empty, or typed and unreadable. */
export function missingFields(draft) {
  const required = requiredKeys(draft.type, draft.fields);
  const shown = fieldsFor(draft.type, draft.fields).map(([key]) => key);
  return [
    ...required.filter((key) => isEmpty(draft.fields[key])),
    ...shown.filter((key) => isInvalid(key, draft.fields[key], draft.fields)),
  ];
}

export const isSupported = (draft) => draft.type !== "unsupported";
export const isSavable = (draft) => isSupported(draft) && missingFields(draft).length === 0;

// Logs whose add route stores "now" and accepts no date.
const UNDATED_LOGS = ["food", "poo", "pee", "vomit"];

/** True when saving would date this record today although the owner said another day. */
export function datedTodayInstead(draft, today) {
  const undated = draft.type === "weight" || (draft.type === "health_log" && UNDATED_LOGS.includes(draft.fields.log_kind));
  return undated && !isEmpty(draft.fields.date) && draft.fields.date !== today;
}

function initiallySelected(draft, today) {
  if (!isSupported(draft) || datedTodayInstead(draft, today)) return false;
  // A typical-interval suggestion is the app's idea, not the owner's: they opt in.
  if (draft.suggested && draft.basis !== "owner_said") return false;
  return draft.confidence === "high";
}

/** Server items → editable drafts. */
export function toDrafts(items, today) {
  return (Array.isArray(items) ? items : [])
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
        linkedTo: item.linked_to,
      };
      return { ...draft, selected: initiallySelected(draft, today) };
    });
}

/** What "Save" would send: ticked, complete and not saved yet. */
export function itemsToSave(drafts, savedIds) {
  return drafts.filter((d) => d.selected && isSavable(d) && !savedIds.has(d.id));
}
