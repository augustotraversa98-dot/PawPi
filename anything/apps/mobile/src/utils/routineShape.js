// Stored routine data is JSONB and has not always been written by today's forms: one production wellness
// routine keeps its items as a schedule OBJECT ({ day, time, frequency }) instead of a list (QA 2026-12-04,
// F-10 / #943). Every reader of a routine's list fields goes through these helpers so a malformed row
// renders as "no items" instead of crashing the screen or stopping the reminders of every other routine.
// Nothing here writes back: the stored row is left exactly as it is.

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

// Photo-check body area ids. The demo seed and older routines saved the English label ("Paws"), which read as an
// unknown area: "Chequeo de PAWS" / "Sacá una foto de Paws" instead of "Foto de las patas".
const BODY_AREA_IDS = ["paws", "ears", "eyes", "teeth", "skin_fur", "face", "full_body", "other", "body"];

// A stored area as its id: "Paws" / "Skin fur" -> "paws" / "skin_fur". Unknown values pass through as given.
export function normalizeBodyArea(bodyArea) {
  if (bodyArea == null || bodyArea === "") return bodyArea;
  const id = String(bodyArea).trim().toLowerCase().replace(/[\s/-]+/g, "_");
  return BODY_AREA_IDS.includes(id) ? id : bodyArea;
}

const ITEM_LIST_FIELDS = ["meals", "walks", "wellnessCheckItems", "medicalCareItems"];

// The routine with every list field in a shape readers can iterate. Fields that are absent stay absent
// (readers distinguish "no schedule" from "empty schedule"); `photoCheckSchedule` keeps null.
export function normalizeRoutineShape(routine) {
  if (!isPlainObject(routine)) return routine;
  let out = routine;
  const set = (key, value) => {
    if (out === routine) out = { ...routine };
    out[key] = value;
  };
  for (const key of ITEM_LIST_FIELDS) {
    if (routine[key] != null && !isCleanItemList(routine[key])) set(key, asItemList(routine[key]));
  }
  if (routine.photoCheckSchedule != null && !isCleanItemList(routine.photoCheckSchedule)) {
    const list = asItemList(routine.photoCheckSchedule);
    set("photoCheckSchedule", list.length > 0 ? list : null);
  }
  const photoList = out.photoCheckSchedule;
  if (Array.isArray(photoList) && photoList.some((s) => normalizeBodyArea(s.bodyArea) !== s.bodyArea)) {
    set(
      "photoCheckSchedule",
      photoList.map((s) => {
        const id = normalizeBodyArea(s.bodyArea);
        return id === s.bodyArea ? s : { ...s, bodyArea: id };
      }),
    );
  }
  if (routine.times != null && !isCleanList(routine.times, (t) => typeof t === "string" && t.trim() !== "")) {
    set("times", asTimeList(routine.times));
  }
  if (routine.days != null && !isCleanList(routine.days, (d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
    set("days", asDayList(routine.days));
  }
  return out;
}

function isCleanList(value, ok) {
  return Array.isArray(value) && value.every(ok);
}

function isCleanItemList(value) {
  return isCleanList(value, isPlainObject);
}
