// What PawPi already knows about a pet, per guided Quick add topic (utils/smartEntry/guided.js). The guided questions skip what
// is already on file, and someone who joined the pet with a code is told what the other person filled in and what is missing.
// Pure: the route reads the rows, this turns them into { topic: facts } with no free text beyond names the household wrote.

const RABIES = /rab|antirr/i;
// The core combination vaccines a vet means by "séxtuple", "triple felina", DHPP and friends.
const CORE = /s[eé]xtupl|qu[ií]ntupl|[oó]ctupl|c[uú][aá]drupl|tripl|polivalent|dhpp|dapp|dhlpp|da2pp|fvrcp|parvo|moquillo|distemper|panleuco|rinotraque/i;

const MAX_NAMES = 3;

const day = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

const names = (rows, key) =>
  [...new Set(rows.map((r) => (typeof r?.[key] === "string" ? r[key].trim().slice(0, 40) : "")).filter(Boolean))].slice(0, MAX_NAMES);

// The latest dose of one kind: the newest date given, and its due date.
function latest(rows, givenKey, dueKey) {
  let best = null;
  for (const row of rows) {
    const given = day(row[givenKey]);
    const due = day(row[dueKey]);
    if (!best || (given || "") > (best.last || "")) best = { last: given, due };
  }
  return best;
}

/**
 * rows: { vaccinations, preventives, routines, reminderTypes, weight, medications, allergies, conditions } (each may be []).
 * reminderTypes: the care types of the pet's active Medical Care reminders ("vaccine", "deworming", "flea_tick"…).
 */
export function knownTopics(rows, today) {
  const vaccinations = rows.vaccinations || [];
  const preventives = rows.preventives || [];
  const routines = rows.routines || [];
  const reminders = new Set(rows.reminderTypes || []);
  const out = {};

  const dose = (list, given, due, reminderType) => {
    if (list.length === 0) return { known: false };
    const l = latest(list, given, due);
    return { known: true, last: l?.last || null, due: l?.due || null, reminder: reminders.has(reminderType) };
  };

  out.rabies = dose(vaccinations.filter((v) => RABIES.test(v.name || "")), "date_given", "expires_on", "vaccine");
  out.core_vaccine = dose(vaccinations.filter((v) => CORE.test(v.name || "")), "date_given", "expires_on", "vaccine");
  out.deworming = dose(preventives.filter((p) => p.treatment_type === "deworming"), "last_given", "next_due", "deworming");
  out.flea_tick = dose(preventives.filter((p) => p.treatment_type === "flea_tick"), "last_given", "next_due", "flea_tick");
  if (out.deworming.known) out.deworming.product = names(preventives.filter((p) => p.treatment_type === "deworming"), "product_name")[0] || null;
  if (out.flea_tick.known) out.flea_tick.product = names(preventives.filter((p) => p.treatment_type === "flea_tick"), "product_name")[0] || null;

  const count = (type) => routines.filter((r) => r.routine_type === type).length;
  out.food = count("feeding") > 0 ? { known: true, count: count("feeding") } : { known: false };
  out.walks = count("walk") > 0 ? { known: true, count: count("walk") } : { known: false };

  const w = rows.weight;
  const value = w && Number(w.weight);
  out.weight = value > 0 ? { known: true, value, unit: w.weight_unit || null, date: day(w.date) } : { known: false };

  const current = (rows.medications || []).filter((m) => !day(m.end_date) || day(m.end_date) >= today);
  out.medications = current.length > 0 ? { known: true, names: names(current, "name") } : { known: false };
  out.allergies = (rows.allergies || []).length > 0 ? { known: true, names: names(rows.allergies, "allergen") } : { known: false };
  out.conditions = (rows.conditions || []).length > 0 ? { known: true, names: names(rows.conditions, "condition") } : { known: false };
  return out;
}

/** The care types inside Medical Care routines' items (routines.medical_care_details.medicalCareItems[].type). */
export function reminderTypesOf(routines) {
  const types = new Set();
  for (const r of routines || []) {
    if (r.routine_type !== "medical_care") continue;
    const items = r.medical_care_details?.medicalCareItems;
    if (!Array.isArray(items)) continue;
    for (const item of items) if (typeof item?.type === "string") types.add(item.type);
  }
  return [...types];
}
