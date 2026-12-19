// Saving what the owner confirmed, one item at a time, through the EXISTING add routes (their owner-or-family gates and
// attribution apply there). Reminders and routines are created through routinesStore.addRoutine, the same path as the
// manual routine screens, so they behave exactly like manual ones (Health → Today, editing, deleting keeps history).

import { DEFAULT_WALK, DEFAULT_WALKS } from "@/constants/walkRoutineDefaults";
import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { routinesQueryKey } from "@/utils/routinesQuery";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { parseDistance, parseWeight } from "@/utils/decimal";
import { datedTodayInstead, firstRingDay, periodDays, shiftDay } from "./review";

const str = (value) => {
  const s = value === undefined || value === null ? "" : String(value).trim();
  return s === "" ? null : s;
};
const int = (value) => (str(value) === null ? null : Number(str(value)));

// Stored in English, exactly as the manual routine screens store them.
const MEAL_NAMES = { 1: ["Meal"], 2: ["Breakfast", "Dinner"], 3: ["Breakfast", "Lunch", "Dinner"] };

/** A day and an optional time the owner gave, as the instant on this phone. Noon when no time was said. */
function instant(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time || "12:00").split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm).toISOString();
}

function feedingRoutine(petId, f) {
  const names = MEAL_NAMES[f.times.length] || [];
  const meals = f.times.map((time, i) => ({
    name: names[i] || "Meal",
    time,
    frequency: "daily",
    days: [],
    reminderEnabled: true,
    timeSensitive: true,
    notes: i === 0 ? str(f.notes) || "" : "",
  }));
  return {
    type: "feeding",
    petId,
    isActive: true,
    meals,
    times: f.times,
    frequency: "custom",
    days: [],
    notificationEnabled: true,
    timeSensitive: true,
    notes: str(f.notes) || "",
    title: "Feeding",
    description: `${meals.length} meal${meals.length > 1 ? "s" : ""} per day`,
  };
}

function walkRoutine(petId, f) {
  const defaults = DEFAULT_WALKS[f.times.length] || [];
  const walks = f.times.map((time, i) => ({
    ...DEFAULT_WALK,
    name: defaults[i]?.name || DEFAULT_WALK.name,
    time,
    notes: i === 0 ? str(f.notes) || "" : "",
  }));
  return {
    type: "walk",
    petId,
    isActive: true,
    walks,
    times: f.times,
    title: "Walks",
    description: `${walks.length} walk${walks.length > 1 ? "s" : ""} per day`,
  };
}

function medicalCareRoutine(petId, item) {
  return {
    type: "medical_care",
    petId,
    isActive: true,
    medicalCareItems: [item],
    title: "Medical Care",
    description: "1 care item",
    notificationEnabled: true,
  };
}

const PREVENTIVE_TYPES = new Set(["flea_tick", "deworming", "heartworm"]);

/** The Medical Care item for a confirmed reminder: a dose course for medication, a dated repeating item otherwise. */
function reminderItem(draft, today, parent, now) {
  const f = draft.fields;
  if (f.care_type === "medication") {
    // A course with an end ("for 7 days") stops ringing after its last day.
    return {
      ...defaultItemFor("medication"),
      name: str(f.title),
      frequency: f.repeat,
      times: f.times,
      startDate: f.next_due || today,
      endDate: str(f.end_date) || "",
    };
  }
  const once = f.repeat === "once";
  const monthly = once || ["monthly", "every_3_months", "every_6_months", "yearly"].includes(f.repeat);
  return {
    ...defaultItemFor(f.care_type || "other"),
    name: str(f.title),
    // The generator repeats a dated item by `frequency`, counting from `nextDue`; `repeatInterval` is what the editor shows.
    // "Única vez" rings once, on its day: "one_time" (the "Other" form's value), and for a flea/tick, deworming or
    // heartworm item the editor's "custom" (no interval), which the generator also reads as the due day only.
    frequency: once ? "one_time" : f.repeat,
    repeatInterval: once ? (PREVENTIVE_TYPES.has(f.care_type) ? "custom" : "one_time") : f.repeat,
    nextDue: f.next_due,
    lastGiven: parent?.fields.date_given || parent?.fields.last_given || "",
    // A vaccine reminder rings a week ahead, as a manual one does, while that moment is still to come. Otherwise (and for
    // short repeats) it rings on the day: a week-ahead alarm already in the past would stay silent until the next repeat.
    reminderTiming: f.care_type === "vaccine" && monthly && shiftDay(f.next_due, 0, -7) >= firstRingDay(now) ? "1w" : "on_due",
  };
}

const LOG_ROUTES = { food: "food-logs", walk: "walk-logs", poo: "poo-logs", pee: "pee-logs", vomit: "vomit-logs", wellness: "wellness-logs" };

/** The body of one health log on one day: a dated log is sent with the instant it happened (time said, else noon). */
function logBody(kind, f, notes, when) {
  const at = when ? instant(when, f.time) : null;
  switch (kind) {
    case "food":
      return {
        foodName: str(f.food_name),
        amount: str(f.amount),
        // The food tracker's appetite (low / normal / high): low or high is its "something changed".
        ...(["low", "normal", "high"].includes(f.appetite) ? { appetite: f.appetite } : {}),
        ...(at ? { loggedAt: at } : {}),
        notes,
      };
    case "walk":
      return {
        durationMinutes: int(f.duration_minutes),
        distance: str(f.distance_km) === null ? null : parseDistance(f.distance_km).value,
        distanceUnit: "km",
        ...(at ? { startTime: at } : {}),
        notes,
      };
    case "wellness":
      return { checkType: "general", ...(at ? { loggedAt: at } : {}), notes };
    case "vomit":
      return { numberOfEpisodes: int(f.episodes), ...(at ? { loggedAt: at } : {}), notes };
    default:
      return { ...(at ? { loggedAt: at } : {}), notes };
  }
}

/**
 * What saving one draft means: { routine }, { url, body }, or { requests: [{ url, body, day }] } for a period (one log per
 * day), plus the lists to refresh.
 *   ctx: { petId, today, t, drafts } — petId is the fallback for a draft that carries no pet of its own.
 */
export function buildSave(draft, { petId: fallbackPetId, today, t, drafts = [], now = new Date() }) {
  const petId = draft.petId ?? fallbackPetId;
  const f = draft.fields;
  const record = (url, body, queryKeys) => ({ url, body: { petId, ...body }, queryKeys });
  const vetKeys = (key) => [[key, petId], ["vet-record-summary", petId], ["vet-summary-readiness", petId]];
  const logKeys = (...names) => [...names, ["health", "timeline"], ["care-ring", petId]];
  // Routes without a date save "now": the day the owner said is kept in the note.
  const notes = datedTodayInstead(draft, today)
    ? [str(f.notes), t("smartEntry.saidDate", { date: formatDisplayDate(f.date) })].filter(Boolean).join(" · ")
    : str(f.notes);

  switch (draft.type) {
    case "vaccination":
      // "Actualizá el que ya está": the same fields go to the record on file instead of a new one.
      if (draft.updateOf != null) {
        return {
          url: "/api/pet-vaccinations",
          method: "PATCH",
          // Only what the owner said: a field left out keeps what is on file (PATCH treats null as "clear it").
          body: Object.fromEntries(
            Object.entries({ id: draft.updateOf, name: str(f.name), dateGiven: str(f.date_given), expiresOn: str(f.expires_on), clinicName: str(f.clinic_name), notes }).filter(
              ([, value]) => value !== null && value !== undefined,
            ),
          ),
          queryKeys: vetKeys("pet-vaccinations"),
        };
      }
      return record(
        "/api/pet-vaccinations",
        { name: str(f.name), dateGiven: str(f.date_given), expiresOn: str(f.expires_on), clinicName: str(f.clinic_name), notes },
        vetKeys("pet-vaccinations"),
      );
    case "medication":
      return record(
        "/api/health/medications",
        {
          name: str(f.name),
          dose: str(f.dose),
          frequency: str(f.frequency),
          prescribedBy: str(f.prescribed_by),
          startDate: str(f.start_date),
          ...(str(f.end_date) ? { endDate: str(f.end_date) } : {}),
          notes,
        },
        vetKeys("pet-medications"),
      );
    case "preventive_treatment":
      return record(
        "/api/health/preventive-treatments",
        {
          productName: str(f.product_name),
          treatmentType: str(f.treatment_type) || "other",
          frequency: str(f.frequency),
          lastGiven: str(f.last_given),
          nextDue: str(f.next_due),
          notes,
        },
        vetKeys("pet-preventive-treatments"),
      );
    case "vet_appointment": {
      const happened = f.appointment_date < today;
      return record(
        "/api/vet-appointments",
        {
          title: str(f.title),
          appointmentDate: f.appointment_date,
          appointmentTime: f.appointment_time,
          clinic: str(f.clinic),
          veterinarian: str(f.veterinarian),
          reasonForVisit: str(f.reason),
          notes,
          // A visit that already happened is history: completed, no reminder.
          ...(happened ? { status: "completed", reminderEnabled: false } : {}),
        },
        [["vet-appointments"], ["vet-appointment-reminders"], ["vet-record-summary", petId]],
      );
    }
    case "weight":
      return record(
        "/api/health/weight-logs",
        { weight: parseWeight(String(f.weight), f.weight_unit).value, weightUnit: f.weight_unit, notes },
        logKeys(["health", "weight-logs"], ["weight-logs", petId]),
      );
    case "health_log": {
      const kind = f.log_kind;
      // "Something changed" ("no está saliendo a correr"): said at the start of the note, where every log shows it.
      // "Esta semana, no sé qué días": the period is said in the note of the one entry.
      const period =
        f.timeframe?.from && f.timeframe?.to
          ? t("smartEntry.followUp.timeframeNote", { from: formatDisplayDate(f.timeframe.from), to: formatDisplayDate(f.timeframe.to) })
          : null;
      const logNotes = [f.usual === "changed" ? t("trackers.shared.somethingChanged") : null, period, notes].filter(Boolean).join(" · ") || null;
      const url = `/api/health/${LOG_ROUTES[kind]}`;
      const queryKeys = logKeys(["health", LOG_ROUTES[kind]], [LOG_ROUTES[kind], petId]);
      // A period ("every morning this week"): the same log on each day, each dated on its own day.
      if (str(f.date) && (str(f.end_date) || (Array.isArray(f.days) && f.days.length > 1)) && periodDays(f).length > 1) {
        const requests = periodDays(f).map((day) => ({ url, body: { petId, ...logBody(kind, f, logNotes, day) }, day }));
        return { requests, queryKeys };
      }
      const dated = !!f.date && (f.date !== today || !!f.time);
      return record(url, logBody(kind, f, logNotes, dated ? f.date : null), queryKeys);
    }
    case "allergy":
      return record(
        "/api/vet-record/allergies",
        { allergen: str(f.allergen), severity: str(f.severity), reaction: str(f.reaction), diagnosedDate: str(f.diagnosed_date), notes },
        vetKeys("vet-record-allergies"),
      );
    case "condition":
      return record(
        "/api/vet-record/conditions",
        { condition: str(f.condition), status: str(f.status) || "active", diagnosedDate: str(f.diagnosed_date), notes },
        vetKeys("vet-record-conditions"),
      );
    case "vet_note":
      return record("/api/vet-record/notes", { vetName: str(f.vet_name), noteDate: f.note_date, note: str(f.note) }, vetKeys("vet-record-notes"));
    // Create only — a cycle already logged is corrected by hand in Historia clínica, never through Voz.
    case "reproductive_cycle":
      return record(
        "/api/health/reproductive-cycles",
        { startDate: str(f.start_date), note: notes || undefined },
        [["reproductive-cycles", petId]],
      );
    case "routine": {
      const routine =
        f.routine_kind === "feeding"
          ? feedingRoutine(petId, f)
          : f.routine_kind === "walk"
            ? walkRoutine(petId, f)
            : medicalCareRoutine(petId, {
                ...defaultItemFor("medication"),
                name: str(f.name),
                dose: str(f.dose) || "",
                frequency: "daily",
                times: f.times,
                startDate: today,
                endDate: str(f.end_date) || "",
                notes: str(f.notes) || "",
              });
      return { routine, queryKeys: [routinesQueryKey(petId)] };
    }
    case "reminder": {
      const parent = drafts.find((d) => d.id === draft.linkedTo);
      return { routine: medicalCareRoutine(petId, reminderItem(draft, today, parent, now)), queryKeys: [routinesQueryKey(petId)] };
    }
    default:
      return null;
  }
}

async function post(url, body, method = "POST") {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`save ${res.status}`);
}

/** Send one plan. A period sends its days in order; if one fails, the error says which day to resume from. */
async function send(plan, addRoutine) {
  if (plan.routine) {
    await addRoutine(plan.routine);
    return;
  }
  if (plan.requests) {
    for (const request of plan.requests) {
      try {
        await post(request.url, request.body);
      } catch (error) {
        throw Object.assign(error, { resumeFrom: request.day });
      }
    }
    return;
  }
  await post(plan.url, plan.body, plan.method);
}

/**
 * Create the given drafts one by one. NEVER throws.
 *   • onSaved(id) fires as soon as an item exists, so it is never sent again;
 *   • a suggested reminder whose own record just failed is held back (reported as failed) so it is retried with it;
 *   • onResume(id, day) fires when a period failed part way: the days before `day` exist, so the retry starts there.
 * @returns {Promise<{ saved: string[], failed: string[], queryKeys: any[][] }>}
 */
export async function saveDrafts(toSave, { petId, today, t, drafts, addRoutine, onSaved, onResume }) {
  const saved = [];
  const failed = [];
  const queryKeys = [];
  for (const draft of toSave) {
    if (draft.linkedTo && failed.includes(draft.linkedTo)) {
      failed.push(draft.id);
      continue;
    }
    try {
      const plan = buildSave(draft, { petId, today, t, drafts });
      await send(plan, addRoutine);
      saved.push(draft.id);
      queryKeys.push(...plan.queryKeys);
      onSaved?.(draft.id);
    } catch (error) {
      failed.push(draft.id);
      // Days already logged are never sent again: a retry starts from the day that failed.
      if (error?.resumeFrom) onResume?.(draft.id, error.resumeFrom);
    }
  }
  return { saved, failed, queryKeys };
}
