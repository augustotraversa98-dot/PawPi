// Correcting a health log itself in Registrar > Historial (Tats, Dec 2026, build 50: "Now we can only add a note, but it
// would be good if we can just go in there and actually change it. In case people make mistakes, we should make sure we
// write down in there last edit at this day at X date and time").
//
// PATCH /api/health/log-history?type=&id=  { fields: { at?, …the type's own fields } }
// Only the fields the history shows (and the time) can change, each checked against the same options the logging forms
// offer. The note stays its own PATCH ({ notes }, utils/logNote). Who may edit is who may add a note: the dog's owner or
// family (resolvePetLogOwner), never a caregiver. "Last edited" (edited_at / edited_by_user_id) is stamped by the
// database (0208, app_stamp_log_edit), never by this code, so it is the same whatever route changed the entry.

import sql from "./sql";
import { callerAndId, loadEditable } from "./logNote";
import { DISTANCE_MAX, readClientDecimal, readClientInteger, readClientWeight } from "@/lib/decimal";
import { invalidNumberResponse, invalidWeightResponse } from "./invalidNumber";

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack", "treat"];

// The options the logging forms offer (Poo/Pee/Vomit tracker modals), stored as these exact values.
export const LOG_OPTIONS = {
  poo: {
    amount: ["small", "medium", "large"],
    shape: ["hard", "normal", "soft", "liquid"],
    color: ["brown", "yellow", "green", "black", "red", "other"],
  },
  pee: {
    volume: ["small", "normal", "large"],
    color: ["pale", "yellow", "dark", "red/pink", "other"],
  },
  vomit: {
    appearance: ["food", "foam", "bile/yellow", "clear liquid", "blood", "other"],
  },
};

const MAX_TEXT = 120;
const MAX_EPISODES = 50;
const MAX_WALK_MINUTES = 24 * 60;
// A log is about something that happened: a few minutes of clock drift, never a day ahead, and not before PawPi's logs.
const FUTURE_SLACK_MS = 5 * 60 * 1000;
const OLDEST = Date.parse("2000-01-01T00:00:00Z");

const bad = (error, field) => ({ error: Response.json({ error, field }, { status: 400 }) });

function readAt(raw) {
  if (typeof raw !== "string") return bad("at must be a date and time", "at");
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms) || ms < OLDEST || ms > Date.now() + FUTURE_SLACK_MS) {
    return bad("at must be a past date and time", "at");
  }
  return { value: new Date(ms).toISOString() };
}

function readText(raw, field) {
  if (raw === null) return { value: null };
  if (typeof raw !== "string") return bad(`${field} must be text`, field);
  const s = raw.trim();
  if (s.length > MAX_TEXT) return bad(`${field} is too long`, field);
  return { value: s || null };
}

function readOption(raw, field, options) {
  return options.includes(raw) ? { value: raw } : bad(`${field} is not one of the options`, field);
}

function readBool(raw, field) {
  return typeof raw === "boolean" ? { value: raw } : bad(`${field} must be true or false`, field);
}

/**
 * Pure: the changes to write for a log of `type` whose current row is `row`, from the client's `fields`.
 * Answers { changes } (column → value; only what was sent) or { error: Response }.
 */
export function readLogEdit(type, row, fields, request) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return bad("fields is required", "fields");
  const changes = {};
  const put = (column, read) => {
    if (read.error) return read;
    changes[column] = read.value;
    return null;
  };
  const has = (k) => Object.prototype.hasOwnProperty.call(fields, k);
  let failed = null;
  const take = (k, column, reader) => {
    if (failed || !has(k)) return;
    failed = put(column, reader(fields[k]));
  };

  take("at", type === "walk" ? "start_time" : "logged_at", readAt);

  switch (type) {
    case "food": {
      if (row?.meal_type === "water") break; // water is one tap: only its time can change
      take("meal_type", "meal_type", (v) => readOption(v, "meal_type", MEAL_TYPES));
      take("food_name", "food_name", (v) => readText(v, "food_name"));
      take("amount", "amount", (v) => readText(v, "amount"));
      break;
    }
    case "walk": {
      take("duration_minutes", "duration_minutes", (v) => {
        const r = readClientInteger(v, { min: 1, max: MAX_WALK_MINUTES });
        return r.invalid ? { error: invalidNumberResponse(request, "whole_number_invalid", "duration_minutes") } : r;
      });
      take("distance", "distance", (v) => {
        const r = readClientDecimal(v, { max: DISTANCE_MAX, maxDecimals: 2 });
        return r.invalid ? { error: invalidNumberResponse(request, "distance_invalid", "distance") } : r;
      });
      // Distances are kilometres everywhere (0164): a corrected distance is stored as km.
      if (!failed && has("distance")) changes.distance_unit = "km";
      break;
    }
    case "weight": {
      // The unit stays the one the entry was logged in; only the number is corrected.
      take("weight", "weight", (v) => {
        const r = readClientWeight(v, row?.weight_unit);
        return r.invalid || r.value == null ? { error: invalidWeightResponse(request, row?.weight_unit) } : r;
      });
      break;
    }
    case "vomit": {
      take("number_of_episodes", "number_of_episodes", (v) => {
        const r = readClientInteger(v, { min: 1, max: MAX_EPISODES });
        return r.invalid || r.value == null
          ? { error: invalidNumberResponse(request, "whole_number_invalid", "number_of_episodes") }
          : r;
      });
      take("appearance", "appearance", (v) => readOption(v, "appearance", LOG_OPTIONS.vomit.appearance));
      break;
    }
    case "poo": {
      for (const k of ["amount", "shape", "color"]) take(k, k, (v) => readOption(v, k, LOG_OPTIONS.poo[k]));
      for (const k of ["blood", "mucus"]) take(k, k, (v) => readBool(v, k));
      break;
    }
    case "pee": {
      for (const k of ["volume", "color"]) take(k, k, (v) => readOption(v, k, LOG_OPTIONS.pee[k]));
      break;
    }
    default:
      // mobility, general_check: only the time.
      break;
  }
  if (failed) return failed;
  if (Object.keys(changes).length === 0) return bad("Nothing to change", "fields");
  return { changes };
}

// One fixed query per table: the whole row to read, and an UPDATE that writes every editable column of the type from the
// merged row (an identifier is never interpolated from the request).
const merged = (row, changes, k) => (Object.prototype.hasOwnProperty.call(changes, k) ? changes[k] : row[k]);

const EDIT_QUERIES = {
  food: {
    load: (id) => sql`SELECT * FROM health_food_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_food_logs
      SET logged_at = ${merged(r, c, "logged_at")}, meal_type = ${merged(r, c, "meal_type")},
          food_name = ${merged(r, c, "food_name")}, amount = ${merged(r, c, "amount")}, updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  walk: {
    load: (id) => sql`SELECT * FROM health_walk_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_walk_logs
      SET start_time = ${merged(r, c, "start_time")}, duration_minutes = ${merged(r, c, "duration_minutes")},
          distance = ${merged(r, c, "distance")}, distance_unit = ${merged(r, c, "distance_unit")}, updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  poo: {
    load: (id) => sql`SELECT * FROM health_poo_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_poo_logs
      SET logged_at = ${merged(r, c, "logged_at")}, amount = ${merged(r, c, "amount")}, shape = ${merged(r, c, "shape")},
          color = ${merged(r, c, "color")}, blood = ${merged(r, c, "blood")}, mucus = ${merged(r, c, "mucus")},
          updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  pee: {
    load: (id) => sql`SELECT * FROM health_pee_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_pee_logs
      SET logged_at = ${merged(r, c, "logged_at")}, volume = ${merged(r, c, "volume")}, color = ${merged(r, c, "color")},
          updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  vomit: {
    load: (id) => sql`SELECT * FROM health_vomit_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_vomit_logs
      SET logged_at = ${merged(r, c, "logged_at")}, number_of_episodes = ${merged(r, c, "number_of_episodes")},
          appearance = ${merged(r, c, "appearance")}, updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  weight: {
    load: (id) => sql`SELECT * FROM health_weight_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_weight_logs
      SET logged_at = ${merged(r, c, "logged_at")}, weight = ${merged(r, c, "weight")}, updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  mobility: {
    load: (id) => sql`SELECT * FROM health_mobility_logs WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_mobility_logs SET logged_at = ${merged(r, c, "logged_at")}, updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
  general_check: {
    load: (id) => sql`SELECT * FROM health_general_checks WHERE id = ${id} LIMIT 1`,
    update: (r, c) => sql`
      UPDATE health_general_checks SET logged_at = ${merged(r, c, "logged_at")}, updated_at = now()
      WHERE id = ${r.id} AND owner_user_id = ${r.owner_user_id}
      RETURNING *
    `,
  },
};

export const EDIT_TYPES = Object.keys(EDIT_QUERIES);

/**
 * PATCH ?type=&id= with { fields }: correct the entry. `type` is one of EDIT_TYPES and `table` its table (for the
 * caregiver check in resolvePetLogOwner). Answers { log } with the whole updated row; the caller shapes it.
 */
export async function patchLogFields(request, type, table) {
  const queries = EDIT_QUERIES[type];
  if (!queries) throw new Error(`patchLogFields: unknown type ${type}`);
  const who = await callerAndId(request);
  if (who.response) return who.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const loaded = await loadEditable({ load: queries.load }, table, who.callerId, who.id);
  if (loaded.response) return loaded.response;
  const { log } = loaded;

  const read = readLogEdit(type, log, body?.fields, request);
  if (read.error) return read.error;

  const [updated] = await queries.update(log, read.changes);
  if (!updated) return Response.json({ error: "Log not found" }, { status: 404 });
  return Response.json({ log: updated }, { status: 200 });
}
