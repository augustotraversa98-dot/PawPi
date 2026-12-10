// Vet Summary → Medications. Builds one entry per medication the pet is on or was given in the window:
//   • every care item of a medical-care ROUTINE (ibuprofen, amoxicillin, flea & tick…; vaccines have their own list),
//   • every current medication in pet_medications (Apoquel added under Medicación y cuidados),
//   • any other medical-care log in the window (grouped by name, as before).
// Adherence is read from the records Today writes, nothing is copied:
//   • health_medical_care_logs — a dose (given / completed / issue_reported) or a note added after it (follow_up);
//   • reminder_dismissals     — a skipped dose (instance_key `reminder_<routineId>_<itemId>_<date>…`), counted as
//     missed only when that day has no dose logged for the item.
// A follow-up note is never counted as a dose.

const FOLLOW_UP = "follow_up";
const MAX_NOTES = 5;

const lower = (s) => (s || "").toString().toLowerCase().trim();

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

const iso = (v) => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (v == null) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const dayOf = (v) => {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  return iso(v)?.slice(0, 10) ?? null;
};

export function buildMedsSummary({ logs = [], routines = [], dismissals = [], petMeds = [] } = {}) {
  const entries = new Map(); // key -> entry
  const byName = new Map(); // lower(name) -> key (first entry with that name)
  const doseDays = new Map(); // routine key -> Set(day)

  const make = (key, { name, dose = null, type = null, frequency = null, source }) => {
    if (entries.has(key)) return entries.get(key);
    const e = {
      name: name || "Medication",
      dose,
      type,
      frequency,
      source,
      given: 0,
      missed: 0,
      issues: 0,
      total: 0,
      lastGivenAt: null,
      notes: [],
    };
    entries.set(key, e);
    if (!byName.has(lower(e.name))) byName.set(lower(e.name), key);
    return e;
  };

  // 1. Routine care items (the routine is the list of what the pet is on). A routine deleted during the window (a finished
  //    course) is listed only when something was logged for it: its doses (step 3) or a skipped dose (step 4).
  const routineItemKeys = new Set();
  const routineItemMeta = new Map();
  for (const r of routines) {
    const items = asObject(r.medical_care_details).medicalCareItems;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || item.id == null || item.type === "vaccine") continue;
      const name = (item.name || item.productName || "").trim();
      if (!name) continue;
      const key = `r:${r.id}:${item.id}`;
      routineItemKeys.add(key);
      const meta = {
        name,
        dose: item.dose || null,
        type: item.type || null,
        frequency: item.frequency || null,
        source: "routine",
      };
      routineItemMeta.set(key, meta);
      if (!r.deleted_at) make(key, meta);
    }
  }

  // 2. Current medications recorded by hand.
  for (const m of petMeds) {
    const name = (m.name || "").trim();
    if (!name || byName.has(lower(name))) continue;
    make(`m:${lower(name)}`, { name, dose: m.dose || null, frequency: m.frequency || null, source: "medication" });
  }

  // 3. Logs: doses first, then notes (so a note finds its dose's entry).
  const keyForLog = (l) => {
    const rk = `r:${l.routine_id}:${l.medical_care_item_id}`;
    if (l.routine_id != null && l.medical_care_item_id != null && routineItemKeys.has(rk)) return rk;
    return byName.get(lower(l.name)) ?? `n:${lower(l.name) || "medication"}`;
  };
  const sorted = [...logs].sort((a, b) => new Date(a.given_at || 0) - new Date(b.given_at || 0));
  for (const l of sorted) {
    if (l.care_type === "vaccine") continue;
    const key = keyForLog(l);
    const e = make(key, routineItemMeta.get(key) ?? { name: l.name, dose: l.dose || null, type: l.care_type || null, source: "log" });
    if (!e.dose && l.dose) e.dose = l.dose;
    const status = lower(l.status);
    const reaction = asObject(l.reaction_or_issue);
    if (status !== FOLLOW_UP) {
      e.total += 1;
      if (/miss|skip/.test(status)) {
        e.missed += 1;
      } else {
        e.given += 1;
        const at = iso(l.given_at);
        if (at && (!e.lastGivenAt || at > e.lastGivenAt)) e.lastGivenAt = at;
        if (key.startsWith("r:")) {
          if (!doseDays.has(key)) doseDays.set(key, new Set());
          doseDays.get(key).add(dayOf(l.given_at));
        }
      }
      if (status === "issue_reported") e.issues += 1;
    } else if (reaction.reaction === "yes") {
      e.issues += 1;
    }
    const text = (l.notes || "").trim();
    if (text) e.notes.push({ date: dayOf(l.given_at), text, issue: status === "issue_reported" || reaction.reaction === "yes" });
  }

  // 4. Skipped doses of routine items.
  const counted = new Set();
  for (const d of dismissals) {
    const k = d.instance_key;
    if (typeof k !== "string" || k.endsWith("::early") || counted.has(k)) continue;
    for (const key of routineItemKeys) {
      const [, routineId, ...rest] = key.split(":");
      const itemId = rest.join(":");
      if (!k.startsWith(`reminder_${routineId}_${itemId}_`)) continue;
      const day = dayOf(d.scheduled_date) ?? dayOf(d.dismissed_at);
      if (day && doseDays.get(key)?.has(day)) break;
      counted.add(k);
      const e = make(key, routineItemMeta.get(key));
      e.missed += 1;
      e.total += 1;
      break;
    }
  }

  const list = [...entries.values()];
  for (const e of list) {
    // Newest notes first, capped so the summary stays one screen per med.
    e.notes = e.notes.slice(-MAX_NOTES).reverse();
  }
  return list;
}
