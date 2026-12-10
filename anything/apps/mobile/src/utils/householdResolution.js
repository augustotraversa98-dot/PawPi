// Which of a dog's reminders has the HOUSEHOLD already done (PR5b 1E)? The health logs are shared by everyone who cares
// for the dog, so when someone else logs a wellness check, a photo check or a care item, this phone can drop its own
// pending alarm for that instance — as soon as it reads the dog again (launch, dog select, foreground).
//
// Logs resolve the PERSISTENT types, with the same matching rules as the Today list (utils/reminderResolution).
// Feeding, walk and (legacy) medication routines have no server link between a log and an instance, so their "Done" is
// stored as a reminder dismissal keyed by the instance id; those dismissals resolve ANY type here. Without that, a dose
// marked done at 20:30 rang again at 21:00 after the app restarted (the done mark lived only in memory).

import { buildResolutionIndex, isInstanceResolved, PERSISTENT_TYPES, instanceKey } from "@/utils/reminderResolution";
import { generateOverdueInstances } from "@/utils/reminderGenerator";

const LOOKBACK_DAYS = 30;

const SOURCES = {
  wellnessLogs: { path: "wellness-logs", pick: (d) => d.logs, limit: 200 },
  weightLogs: { path: "weight-logs", pick: (d) => d.logs, limit: 50 },
  medicalLogs: { path: "medical-care-logs", pick: (d) => d.logs, limit: 200 },
  photoChecks: { path: "photo-checks", pick: (d) => d.photoChecks, limit: 100 },
};

function sourceFor(reminder) {
  switch (reminder.type) {
    case "wellness_check":
      return reminder.checkType === "weight" ? "weightLogs" : "wellnessLogs";
    case "medical_care":
      return "medicalLogs";
    case "photo_check":
      return "photoChecks";
    default:
      return null;
  }
}

/**
 * The instances to check: the upcoming ones, plus past ones that still have a running snooze (their alarm is pending
 * although the forward generator no longer produces them).
 */
export function resolutionCandidates(generated, routines, snoozes = {}, now = new Date()) {
  const snoozed = new Set(
    Object.keys(snoozes).filter((id) => new Date(snoozes[id]).getTime() > now.getTime()),
  );
  const past =
    snoozed.size === 0
      ? []
      : (routines || [])
          .flatMap((r) => generateOverdueInstances(r, { lookbackDays: LOOKBACK_DAYS, now }))
          .filter((r) => snoozed.has(r.id));
  return [...(generated || []), ...past].filter((r) => r && r.id != null);
}

// The instance keys this person marked done or skipped (heads-up "::early" closes are not a done mark).
async function fetchDismissedKeys(petId) {
  const res = await fetch(`/api/health/reminder-dismissals?petId=${petId}`);
  if (!res.ok) throw new Error(`reminder-dismissals: ${res.status}`);
  const body = await res.json();
  return new Set(
    (body?.dismissals ?? [])
      .map((d) => d?.instance_key)
      .filter((k) => typeof k === "string" && !k.endsWith("::early")),
  );
}

/**
 * Read the logs these instances need and say which are done.
 * @returns {Promise<{ resolved: Set<string>, complete: boolean }>} `complete` is false when a read failed: what could not
 *   be checked is simply not in `resolved` (it keeps ringing, the safe failure).
 */
export async function fetchResolvedIds(petId, instances, now = new Date()) {
  const list = instances || [];
  const needed = [
    ...new Set(list.filter((r) => PERSISTENT_TYPES.has(r.type)).map(sourceFor).filter(Boolean)),
  ];
  if (petId == null || list.length === 0) return { resolved: new Set(), complete: true };

  const since = new Date(now.getTime() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const rows = {};
  let complete = true;
  let dismissed = new Set();
  await Promise.all([
    fetchDismissedKeys(petId).then(
      (keys) => {
        dismissed = keys;
      },
      (error) => {
        complete = false;
        console.warn("[householdResolution] could not read reminder-dismissals", error?.message);
      },
    ),
    ...needed.map(async (key) => {
      const { path, pick, limit } = SOURCES[key];
      try {
        const res = await fetch(`/api/health/${path}?petId=${petId}&limit=${limit}&since=${since}`);
        if (!res.ok) throw new Error(`${path}: ${res.status}`);
        rows[key] = pick(await res.json()) ?? [];
      } catch (error) {
        complete = false;
        console.warn("[householdResolution] could not read", path, error?.message);
      }
    }),
  ]);
  // Doses marked on THIS phone with no connection are not on the server yet: they still count, so their alarms are
  // not armed again after a restart while offline (utils/offlineOutbox). Best effort.
  try {
    // eslint-disable-next-line global-require
    const pending = require("@/utils/offlineOutbox")
      .pendingMedicalLogs()
      .filter((l) => String(l.pet_id) === String(petId));
    if (pending.length > 0) rows.medicalLogs = [...(rows.medicalLogs || []), ...pending];
  } catch {
    // the outbox is optional here
  }
  const index = buildResolutionIndex(rows);
  const resolved = new Set(
    list.filter((r) => dismissed.has(instanceKey(r)) || isInstanceResolved(r, index)).map((r) => r.id),
  );
  return { resolved, complete };
}
