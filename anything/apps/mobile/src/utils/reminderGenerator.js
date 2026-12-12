import { ROUTINE_TYPES, ROUTINE_FREQUENCY } from "@/data/routinesData";
import { REMINDER_STATUS } from "@/data/remindersData";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { normalizeRoutineShape } from "@/utils/routineShape";
import { displayMealName } from "@/utils/mealNames";
import {
  gt,
  actionLabel,
  photoCheckTitle,
  photoCheckDescription,
} from "@/utils/generatedCopy";

// A soft-deleted routine must generate NO reminders — neither forward nor overdue —
// independent of its is_active flag (delete also flips is_active off, but pausing
// shares that flag, so deletion needs its own marker). Checks both the app-format
// `deletedAt` and the raw `deleted_at` so any shape that reaches the generators is
// caught. This is the one boundary that distinguishes "deleted" (gone everywhere)
// from "inactive/paused" (still listed, regenerates when re-enabled).
export function isRoutineDeleted(routine) {
  return Boolean(routine?.deletedAt || routine?.deleted_at);
}

// =========================================================================
// Dev-time cadence guard
//
// Every cadence-driven routine type now resolves its schedule through the shared
// cadence layer, so the redesigned ScheduleBlock can offer any cadence on any of
// these types and it will actually fire. This guard makes that contract explicit:
// if a routine ever carries a cadence its generator path cannot honor, fail
// LOUDLY in development instead of silently emitting nothing. No-op in production.
//
// "ALL" = every value in ROUTINE_FREQUENCY is honored (forward and, for the
// persistent types, overdue). A Set lists the only honored cadences. A type
// absent from the map is not driven by this layer and is left unchecked (the
// legacy single-purpose types — medication/general-check/weight-check/preventive/
// vaccine — keep their own narrower handling and are out of the redesign's
// ScheduleBlock scope).
// =========================================================================
const CADENCE_SUPPORT = {
  [ROUTINE_TYPES.WELLNESS_CHECK]: "ALL",
  [ROUTINE_TYPES.PHOTO_CHECK]: "ALL",
  [ROUTINE_TYPES.FEEDING]: "ALL",
  [ROUTINE_TYPES.WALK]: "ALL",
  [ROUTINE_TYPES.MEDICAL_CARE]: "ALL",
  // A vet appointment is a single dated event — recurring/hourly cadences are
  // genuinely N/A and must never be offered for it.
  [ROUTINE_TYPES.VET_APPOINTMENT]: new Set([ROUTINE_FREQUENCY.ONCE]),
};

// The cadences a routine actually carries. Most types hold one per schedule item;
// the legacy date-set types carry a single routine-level frequency.
function collectRoutineCadences(routine) {
  const itemLists = {
    [ROUTINE_TYPES.WELLNESS_CHECK]: routine.wellnessCheckItems,
    [ROUTINE_TYPES.PHOTO_CHECK]: routine.photoCheckSchedule,
    [ROUTINE_TYPES.FEEDING]: routine.meals,
    [ROUTINE_TYPES.WALK]: routine.walks,
    [ROUTINE_TYPES.MEDICAL_CARE]: routine.medicalCareItems,
  };
  const items = itemLists[routine.type];
  if (Array.isArray(items)) {
    return items.map((i) => i?.frequency).filter(Boolean);
  }
  return routine.frequency ? [routine.frequency] : [];
}

function assertCadenceHonored(routine) {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  if (!routine) return;
  const support = CADENCE_SUPPORT[routine.type];
  if (!support || support === "ALL") return;
  for (const frequency of collectRoutineCadences(routine)) {
    if (!support.has(frequency)) {
      throw new Error(
        `[reminderGenerator] ${routine.type} cannot honor cadence "${frequency}" — ` +
          `the schedule would silently never fire. Supported: ${[...support].join(", ")}.`,
      );
    }
  }
}

/**
 * Generate reminders from a routine
 * Creates reminders for the next 7-14 days based on routine schedule
 */
export function generateRemindersFromRoutine(rawRoutine, daysAhead = 14) {
  // Malformed stored lists (e.g. an object where a list belongs) read as empty instead of throwing.
  const routine = normalizeRoutineShape(rawRoutine);
  assertCadenceHonored(routine);
  if (isRoutineDeleted(routine) || !routine.isActive || !routine.notificationEnabled) {
    return [];
  }

  const reminders = [];
  const now = new Date();
  const endDate = new Date();
  endDate.setDate(endDate.getDate() + daysAhead);

  // Get primary action based on routine type
  const primaryAction = getPrimaryActionForRoutineType(routine.type);

  // Get related tracker
  const relatedTracker = getRelatedTrackerForRoutineType(routine.type);

  switch (routine.type) {
    case ROUTINE_TYPES.FEEDING:
      return generateFeedingReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.WALK:
      return generateWalkReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.MEDICATION:
      return generateMedicationReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.PHOTO_CHECK:
      return generatePhotoCheckReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.GENERAL_CHECK:
      return generateGeneralCheckReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.WEIGHT_CHECK:
      return generateWeightCheckReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.PREVENTIVE:
      return generatePreventiveReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.VACCINE:
      return generateVaccineReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.VET_APPOINTMENT:
      return generateVetAppointmentReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    case ROUTINE_TYPES.MEDICAL_CARE:
      return generateMedicalCareReminders(routine, now, endDate);

    case ROUTINE_TYPES.WELLNESS_CHECK:
      return generateWellnessCheckReminders(
        routine,
        now,
        endDate,
        primaryAction,
        relatedTracker,
      );

    default:
      return [];
  }
}

// =========================================================================
// Instance id convention — `reminder_<routineId>_<item/part>_<dateStr>[_idx]`,
// where dateStr is `currentDate.toISOString().split("T")[0]`: the UTC date of
// LOCAL midnight. For UTC+ timezones that is one day BEHIND the local calendar
// day (local Jun 10 → "2026-06-09"). Ids are deterministic and double as the
// durable dismissal key (reminder_dismissals.instance_key), so this scheme is
// locked for compatibility with stored rows. NEVER derive a local/user-facing
// date from an id — use the reminder's scheduledAt. (Migrating the id scheme
// is backlogged; it requires migrating stored dismissal keys.)
//
// INTRA-DAY EXCEPTION (HOURLY only): a date-only id collides for sibling
// occurrences on the same day, so the HOURLY cadence — and ONLY that cadence —
// appends the occurrence's local time as `_HHMM` (e.g. `..._2026-06-10_1200`).
// All other cadences (daily/once/weekly/biweekly/month-multiple) keep the
// date-only form byte-for-byte, so their existing dismissal keys still match.
// =========================================================================
function generateFeedingReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const meals = Array.isArray(routine.meals) ? routine.meals : [];

  // Generate reminders for each meal based on its individual schedule
  meals.forEach((meal, mealIndex) => {
    // Skip if meal reminders are disabled
    if (meal.reminderEnabled === false) {
      return;
    }

    // A meal stored without a time cannot ring: skip only it. (`meal.time.split` threw, and the whole routine's
    // reminders were dropped by the caller.)
    if (!/^\d{1,2}:\d{2}/.test(String(meal.time ?? ""))) return;
    const mealId = meal.id || `${routine.id}_meal_${mealIndex}`;
    const [hours, minutes] = meal.time.split(":");
    const frequency = meal.frequency || ROUTINE_FREQUENCY.DAILY;

    // Stock names are stored in English ("Breakfast"): shown in the app language (R3-5-05).
    const mealName = displayMealName(meal.name);
    const pushMeal = (scheduledTime, id) => {
      reminders.push({
        id,
        routineId: routine.id,
        mealId: mealId,
        petId: routine.petId,
        type: "feeding",
        title: mealName || gt("generatedUi.meal.defaultTitle", "Meal"),
        description:
          meal.notes ||
          gt("generatedUi.timeFor", "Time for {{name}}", {
            name: (
              mealName || gt("generatedUi.meal.defaultName", "meal")
            ).toLowerCase(),
          }),
        scheduledAt: scheduledTime.toISOString(),
        nextTriggerAt: scheduledTime.toISOString(),
        status: REMINDER_STATUS.UPCOMING,
        priority: "medium",
        timeSensitive: meal.timeSensitive ?? false,
        notificationEnabled: meal.reminderEnabled ?? true,
        relatedTracker: relatedTracker,
        primaryAction,
        notes: meal.notes || "",
        completedAt: null,
        snoozedUntil: null,
      });
    };

    // HOURLY: intra-day interval series — same machinery as the other paths.
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(meal, routine);
      const anchor = getHourlyAnchor(
        routine,
        meal,
        parseInt(hours),
        parseInt(minutes),
        now,
      );
      hourlyOccurrences(anchor, intervalHours, now, endDate, {
        includeEnd: true,
      }).forEach((occ) => {
        pushMeal(
          occ,
          `reminder_${routine.id}_${mealId}_${
            startOfDay(occ).toISOString().split("T")[0]
          }_${hourlyIdSuffix(occ)}`,
        );
      });
      return;
    }

    // Day-pattern set (DAILY/WEEKDAYS/WEEKENDS/CUSTOM), anchored date set
    // (month-multiple/once), and weekly/biweekly preferred-day matching.
    const mealDays = getMealActiveDays(meal);
    const cadenceDates = buildCadenceDateSet(
      routine,
      meal,
      frequency,
      endDate,
      now,
    );
    const isWeekly = frequency === ROUTINE_FREQUENCY.WEEKLY;
    const isBiweekly = frequency === ROUTINE_FREQUENCY.BIWEEKLY;
    const preferredDay = meal.preferredDay ?? 6;
    // Multi-day weekly/biweekly: explicit days[] (Mon=0); null → legacy single
    // preferredDay path (byte-for-byte). Biweekly "on" weeks anchor on startDate.
    const multiDays = weeklyMultiDays(meal, frequency);
    const biweeklyAnchor = multiDays ? getScheduleAnchor(routine, meal, now) : null;

    let currentDate = new Date(now);
    currentDate.setHours(0, 0, 0, 0);

    while (currentDate <= endDate) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7; // Convert to Monday=0
      let shouldSchedule;
      if (cadenceDates) {
        shouldSchedule = cadenceDates.has(currentDate.getTime());
      } else if (isWeekly || isBiweekly) {
        shouldSchedule = multiDays
          ? multiDays.includes(dayOfWeek) &&
            (isWeekly || isBiweeklyOnWeek(currentDate, biweeklyAnchor))
          : dayOfWeek === preferredDay;
      } else {
        // DAILY / WEEKDAYS / WEEKENDS / CUSTOM
        shouldSchedule = mealDays.includes(dayOfWeek);
      }

      if (shouldSchedule) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime >= now) {
          const dateStr = currentDate.toISOString().split("T")[0];
          pushMeal(scheduledTime, `reminder_${routine.id}_${mealId}_${dateStr}`);
        }

        if (isWeekly && !multiDays) {
          currentDate.setDate(currentDate.getDate() + 7);
        } else if (isBiweekly && !multiDays) {
          currentDate.setDate(currentDate.getDate() + 14);
        } else {
          currentDate.setDate(currentDate.getDate() + 1);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  });

  return reminders;
}


// Preset walk names a routine was saved with before they were localized (WalkRoutineModal / useWalkRoutineState):
// "Mango · Morning walk" in a Spanish bell (TestFlight 1.0.7). A name the owner typed is kept as is.
const PRESET_WALK_KEYS = {
  "morning walk": ["walkRoutine.morningWalk", "Morning walk"],
  "evening walk": ["walkRoutine.eveningWalk", "Evening walk"],
  walk: ["walkRoutine.walkName", "Walk"],
};

/** Pure: the walk's name for reminders, in the app language when it is one of the preset names. */
export function localizedWalkName(name) {
  const trimmed = String(name ?? "").trim();
  // A walk saved without a name (or with only spaces) still gets a readable reminder.
  if (!trimmed) return gt("walkRoutine.walkName", "Walk");
  const preset = PRESET_WALK_KEYS[trimmed.toLowerCase()];
  if (!preset) return trimmed;
  const localized = gt(preset[0], preset[1]);
  // Same words in this language ("Morning Walk" in English): keep the casing it was saved with.
  return localized.toLowerCase() === trimmed.toLowerCase() ? trimmed : localized;
}

function generateWalkReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const walks = Array.isArray(routine.walks) ? routine.walks : [];

  walks.forEach((walk, index) => {
    // A walk stored without a time cannot ring: skip only it, not the routine's other walks.
    if (!/^\d{1,2}:\d{2}/.test(String(walk.time ?? ""))) return;
    const [hours, minutes] = walk.time.split(":");
    const frequency = walk.frequency || ROUTINE_FREQUENCY.DAILY;

    // A walk saved without a name (or with only spaces) still gets a readable reminder.
    // The preset names were stored in English ("Morning walk") even in Spanish; show them in the app language.
    const walkName = localizedWalkName(walk.name);
    const pushWalk = (scheduledTime, id) => {
      reminders.push({
        id,
        routineId: routine.id,
        petId: routine.petId,
        type: "walk",
        title: walkName,
        description: gt("generatedUi.timeFor", "Time for {{name}}", {
          name: walkName.toLowerCase(),
        }),
        scheduledAt: scheduledTime.toISOString(),
        nextTriggerAt: scheduledTime.toISOString(),
        status: REMINDER_STATUS.UPCOMING,
        priority: "medium",
        timeSensitive: walk.timeSensitive ?? routine.timeSensitive ?? false,
        notificationEnabled:
          walk.reminderEnabled ?? routine.notificationEnabled ?? true,
        relatedTracker: relatedTracker,
        primaryAction,
        // Walk-specific data for countdown card and start walk flow
        relatedWalk: {
          name: walkName,
          durationMinutes: walk.durationMinutes || 30,
          pace: walk.pace || "normal",
          notes: walk.notes || "",
        },
        walkDuration: walk.durationMinutes || 30,
        walkPace: walk.pace || "normal",
        notes: walk.notes || "",
        completedAt: null,
        snoozedUntil: null,
      });
    };

    // HOURLY: intra-day interval series — same machinery as the other paths.
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(walk, routine);
      const anchor = getHourlyAnchor(
        routine,
        walk,
        parseInt(hours),
        parseInt(minutes),
        now,
      );
      hourlyOccurrences(anchor, intervalHours, now, endDate, {
        includeEnd: true,
      }).forEach((occ) => {
        pushWalk(
          occ,
          `reminder_${routine.id}_${
            startOfDay(occ).toISOString().split("T")[0]
          }_${index}_${hourlyIdSuffix(occ)}`,
        );
      });
      return;
    }

    // Day-pattern set (DAILY/WEEKDAYS/WEEKENDS/CUSTOM), anchored date set
    // (month-multiple/once), and weekly/biweekly preferred-day matching.
    const walkDays = getWalkActiveDays(walk);
    const cadenceDates = buildCadenceDateSet(
      routine,
      walk,
      frequency,
      endDate,
      now,
    );
    const isWeekly = frequency === ROUTINE_FREQUENCY.WEEKLY;
    const isBiweekly = frequency === ROUTINE_FREQUENCY.BIWEEKLY;
    const preferredDay = walk.preferredDay ?? 6;
    // Multi-day weekly/biweekly: explicit days[] (Mon=0); null → legacy single
    // preferredDay path (byte-for-byte). Biweekly "on" weeks anchor on startDate.
    const multiDays = weeklyMultiDays(walk, frequency);
    const biweeklyAnchor = multiDays ? getScheduleAnchor(routine, walk, now) : null;

    let currentDate = new Date(now);
    currentDate.setHours(0, 0, 0, 0);

    while (currentDate <= endDate) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7; // Convert to Monday=0
      let shouldSchedule;
      if (cadenceDates) {
        shouldSchedule = cadenceDates.has(currentDate.getTime());
      } else if (isWeekly || isBiweekly) {
        shouldSchedule = multiDays
          ? multiDays.includes(dayOfWeek) &&
            (isWeekly || isBiweeklyOnWeek(currentDate, biweeklyAnchor))
          : dayOfWeek === preferredDay;
      } else {
        // DAILY / WEEKDAYS / WEEKENDS / CUSTOM
        shouldSchedule = walkDays.includes(dayOfWeek);
      }

      if (shouldSchedule) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime >= now) {
          const dateStr = currentDate.toISOString().split("T")[0];
          pushWalk(scheduledTime, `reminder_${routine.id}_${dateStr}_${index}`);
        }

        if (isWeekly && !multiDays) {
          currentDate.setDate(currentDate.getDate() + 7);
        } else if (isBiweekly && !multiDays) {
          currentDate.setDate(currentDate.getDate() + 14);
        } else {
          currentDate.setDate(currentDate.getDate() + 1);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  });

  return reminders;
}

function generateMedicationReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const times = Array.isArray(routine.times) ? routine.times : [];
  // Date-only strings ("YYYY-MM-DD") must be read as LOCAL calendar days. `new Date(str)`
  // parses them as UTC midnight, which on a UTC-negative device (Buenos Aires) is 21:00 of
  // the PREVIOUS day: the course started a day early and its last day was dropped
  // (AUDIT_2026-09 A-12).
  const startDate = parseLocalDate(routine.startDate) ?? new Date();
  const medicationEndDate = parseLocalDate(routine.endDate) ?? endDate;

  let currentDate = new Date(Math.max(now, startDate));
  currentDate.setHours(0, 0, 0, 0);

  while (currentDate <= endDate && currentDate <= medicationEndDate) {
    times.forEach((time, index) => {
      const [hours, minutes] = time.split(":");
      const scheduledTime = new Date(currentDate);
      scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

      if (scheduledTime >= now) {
        reminders.push({
          id: `reminder_${routine.id}_${
            currentDate.toISOString().split("T")[0]
          }_${index}`,
          routineId: routine.id,
          petId: routine.petId,
          type: "medication",
          title:
            routine.medicationName ||
            gt("generatedUi.medication.defaultTitle", "Medication"),
          description: `${
            routine.dose || gt("generatedUi.medication.dose", "Dose")
          } - ${
            routine.instructions ||
            gt("generatedUi.medication.instructions", "Take medication")
          }`,
          scheduledAt: scheduledTime.toISOString(),
          nextTriggerAt: scheduledTime.toISOString(),
          status: REMINDER_STATUS.UPCOMING,
          priority: "high",
          timeSensitive: routine.timeSensitive ?? true,
          notificationEnabled: routine.notificationEnabled ?? true,
          relatedTracker: relatedTracker,
          primaryAction,
          completedAt: null,
          snoozedUntil: null,
        });
      }
    });

    currentDate.setDate(currentDate.getDate() + 1);
  }

  return reminders;
}

function generatePhotoCheckReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];

  // Support both new multi-area format and legacy single-area format
  const photoCheckSchedules =
    routine.photoCheckSchedule && Array.isArray(routine.photoCheckSchedule)
      ? routine.photoCheckSchedule
      : routine.bodyArea
        ? [
            {
              bodyArea: routine.bodyArea,
              frequency: routine.frequency || ROUTINE_FREQUENCY.WEEKLY,
              preferredDay: routine.preferredDay ?? 6,
              preferredTime: routine.times?.[0] || "10:00",
              reminderEnabled: routine.notificationEnabled ?? true,
              timeSensitive: routine.timeSensitive ?? false,
              notes: routine.notes || "",
            },
          ]
        : [];

  // Generate reminders for each body area
  photoCheckSchedules.forEach((schedule, scheduleIndex) => {
    // Skip if reminders disabled for this area
    if (schedule.reminderEnabled === false) {
      return;
    }

    const preferredDay = schedule.preferredDay ?? 6; // Sunday
    const [hours, minutes] = (schedule.preferredTime || "10:00").split(":");
    const frequency = schedule.frequency || ROUTINE_FREQUENCY.WEEKLY;

    // HOURLY: intra-day interval series — the same machinery as the wellness /
    // medical-care hourly cadence. Replaces the once-per-day weekday walk.
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(schedule, routine);
      const anchor = getHourlyAnchor(
        routine,
        schedule,
        parseInt(hours),
        parseInt(minutes),
        now,
      );
      hourlyOccurrences(anchor, intervalHours, now, endDate, {
        includeEnd: true,
      }).forEach((occ) => {
        reminders.push({
          id: `reminder_${routine.id}_${schedule.bodyArea}_${
            startOfDay(occ).toISOString().split("T")[0]
          }_${hourlyIdSuffix(occ)}`,
          routineId: routine.id,
          photoCheckScheduleIndex: scheduleIndex,
          petId: routine.petId,
          type: "photo_check",
          title: photoCheckTitle(schedule.bodyArea),
          description: photoCheckDescription(schedule.bodyArea),
          scheduledAt: occ.toISOString(),
          nextTriggerAt: occ.toISOString(),
          status: REMINDER_STATUS.UPCOMING,
          priority: "medium",
          timeSensitive: schedule.timeSensitive ?? false,
          notificationEnabled: schedule.reminderEnabled ?? true,
          relatedTracker: relatedTracker,
          relatedBodyArea: schedule.bodyArea,
          primaryAction,
          notes: schedule.notes || "",
          completedAt: null,
          snoozedUntil: null,
        });
      });
      return;
    }

    // Daily photo checks fire every day, ignoring preferredDay (same rule as
    // daily wellness checks).
    const isDaily = frequency === ROUTINE_FREQUENCY.DAILY;
    // Month-multiple and ONCE cadences match by an anchored date set, not weekday.
    const cadenceDates = buildCadenceDateSet(
      routine,
      schedule,
      frequency,
      endDate,
      now,
    );
    // weekday / weekend / custom cadences match by a weekday set (null otherwise).
    const activeDays = dayPatternActiveDays(schedule, frequency);
    // Multi-day weekly/biweekly: explicit days[] (Mon=0); null → legacy single
    // preferredDay path (byte-for-byte). Biweekly "on" weeks anchor on startDate.
    const multiDays = weeklyMultiDays(schedule, frequency);
    const biweeklyAnchor = multiDays
      ? getScheduleAnchor(routine, schedule, now)
      : null;

    // Never emit before the schedule's startDate (forward twin of the overdue
    // clamp): daily/weekday/weekly cadences enumerate from `now`, so without this
    // a schedule starting tomorrow would emit a today (pre-start) occurrence.
    const forwardStart = forwardEnumStart(now, schedule.startDate);

    let currentDate = new Date(now);
    currentDate.setHours(0, 0, 0, 0);

    // Find next occurrence of preferred day
    while (currentDate <= endDate) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7;
      const matchesDay = cadenceDates
        ? cadenceDates.has(currentDate.getTime())
        : activeDays
          ? activeDays.includes(dayOfWeek)
          : multiDays
            ? multiDays.includes(dayOfWeek) &&
              (frequency === ROUTINE_FREQUENCY.WEEKLY ||
                isBiweeklyOnWeek(currentDate, biweeklyAnchor))
            : isDaily || dayOfWeek === preferredDay;

      if (matchesDay) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime >= forwardStart) {
    
          reminders.push({
            id: `reminder_${routine.id}_${schedule.bodyArea}_${
              currentDate.toISOString().split("T")[0]
            }`,
            routineId: routine.id,
            photoCheckScheduleIndex: scheduleIndex,
            petId: routine.petId,
            type: "photo_check",
            title: photoCheckTitle(schedule.bodyArea),
            description: photoCheckDescription(schedule.bodyArea),
            scheduledAt: scheduledTime.toISOString(),
            nextTriggerAt: scheduledTime.toISOString(),
            status: REMINDER_STATUS.UPCOMING,
            priority: "medium",
            timeSensitive: schedule.timeSensitive ?? false,
            notificationEnabled: schedule.reminderEnabled ?? true,
            relatedTracker: relatedTracker,
            relatedBodyArea: schedule.bodyArea,
            primaryAction,
            notes: schedule.notes || "",
            completedAt: null,
            snoozedUntil: null,
          });
        }

        // Move to next occurrence based on frequency (date-set, day-pattern and
        // multi-day weekly/biweekly cadences walk day-by-day; their predicate
        // governs matching)
        if (isDaily || cadenceDates || activeDays || multiDays) {
          currentDate.setDate(currentDate.getDate() + 1);
        } else if (frequency === ROUTINE_FREQUENCY.WEEKLY) {
          currentDate.setDate(currentDate.getDate() + 7);
        } else if (frequency === ROUTINE_FREQUENCY.BIWEEKLY) {
          currentDate.setDate(currentDate.getDate() + 14);
        } else {
          currentDate.setDate(currentDate.getDate() + 30);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  });

  return reminders;
}

function generateGeneralCheckReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const [hours, minutes] = (routine.times?.[0] || "20:00").split(":");

  if (routine.frequency === ROUTINE_FREQUENCY.DAILY) {
    let currentDate = new Date(now);
    currentDate.setHours(0, 0, 0, 0);

    while (currentDate <= endDate) {
      const scheduledTime = new Date(currentDate);
      scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

      if (scheduledTime >= now) {
        reminders.push({
          id: `reminder_${routine.id}_${
            currentDate.toISOString().split("T")[0]
          }`,
          routineId: routine.id,
          petId: routine.petId,
          type: "general_check",
          title: gt("generatedUi.generalCheck.title", "General Check"),
          description: gt(
            "generatedUi.generalCheck.description",
            "Check your pet's overall health",
          ),
          scheduledAt: scheduledTime.toISOString(),
          nextTriggerAt: scheduledTime.toISOString(),
          status: REMINDER_STATUS.UPCOMING,
          priority: "medium",
          timeSensitive: routine.timeSensitive ?? true,
          notificationEnabled: routine.notificationEnabled ?? true,
          relatedTracker: relatedTracker,
          primaryAction,
          completedAt: null,
          snoozedUntil: null,
        });
      }

      currentDate.setDate(currentDate.getDate() + 1);
    }
  } else {
    // Weekly/Biweekly anchor on preferredDay; month-multiple and ONCE cadences
    // on the anchored date set.
    const preferredDay = routine.preferredDay ?? 6;
    const cadenceDates = buildCadenceDateSet(
      routine,
      null,
      routine.frequency,
      endDate,
      now,
    );
    let currentDate = new Date(now);
    currentDate.setHours(0, 0, 0, 0);

    while (currentDate <= endDate) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7;
      const matchesDay = cadenceDates
        ? cadenceDates.has(currentDate.getTime())
        : dayOfWeek === preferredDay;

      if (matchesDay) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime >= now) {
          reminders.push({
            id: `reminder_${routine.id}_${
              currentDate.toISOString().split("T")[0]
            }`,
            routineId: routine.id,
            petId: routine.petId,
            type: "general_check",
            title: gt("generatedUi.generalCheck.title", "General Check"),
            description: gt(
              "generatedUi.generalCheck.description",
              "Check your pet's overall health",
            ),
            scheduledAt: scheduledTime.toISOString(),
            nextTriggerAt: scheduledTime.toISOString(),
            status: REMINDER_STATUS.UPCOMING,
            priority: "medium",
            timeSensitive: routine.timeSensitive ?? true,
            notificationEnabled: routine.notificationEnabled ?? true,
            relatedTracker: relatedTracker,
            primaryAction,
            completedAt: null,
            snoozedUntil: null,
          });
        }

        if (cadenceDates) {
          currentDate.setDate(currentDate.getDate() + 1);
        } else {
          const increment =
            routine.frequency === ROUTINE_FREQUENCY.WEEKLY ? 7 : 14;
          currentDate.setDate(currentDate.getDate() + increment);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  }

  return reminders;
}

function generateWeightCheckReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const preferredDay = routine.preferredDay ?? 6;
  const [hours, minutes] = (routine.times?.[0] || "09:00").split(":");
  // Month-multiple and ONCE cadences match by an anchored date set, not weekday.
  const cadenceDates = buildCadenceDateSet(
    routine,
    null,
    routine.frequency,
    endDate,
    now,
  );

  let currentDate = new Date(now);
  currentDate.setHours(0, 0, 0, 0);

  while (currentDate <= endDate) {
    const dayOfWeek = (currentDate.getDay() + 6) % 7;
    const matchesDay = cadenceDates
      ? cadenceDates.has(currentDate.getTime())
      : dayOfWeek === preferredDay;

    if (matchesDay) {
      const scheduledTime = new Date(currentDate);
      scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

      if (scheduledTime >= now) {
        reminders.push({
          id: `reminder_${routine.id}_${
            currentDate.toISOString().split("T")[0]
          }`,
          routineId: routine.id,
          petId: routine.petId,
          type: "weight_check",
          title: gt("generatedUi.weightCheck.title", "Weight Check"),
          description: gt(
            "generatedUi.weightCheck.description",
            "Log your pet's weight",
          ),
          scheduledAt: scheduledTime.toISOString(),
          nextTriggerAt: scheduledTime.toISOString(),
          status: REMINDER_STATUS.UPCOMING,
          priority: "low",
          timeSensitive: false,
          notificationEnabled: routine.notificationEnabled ?? true,
          relatedTracker: relatedTracker,
          primaryAction,
          completedAt: null,
          snoozedUntil: null,
        });
      }

      const increment = cadenceDates
        ? 1 // date-set cadences walk day-by-day; the anchored date set governs matching
        : routine.frequency === ROUTINE_FREQUENCY.WEEKLY
          ? 7
          : routine.frequency === ROUTINE_FREQUENCY.BIWEEKLY
            ? 14
            : 30;
      currentDate.setDate(currentDate.getDate() + increment);
    } else {
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }

  return reminders;
}

function generatePreventiveReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const nextDue = routine.nextDue ? new Date(routine.nextDue) : null;

  if (nextDue && nextDue >= now && nextDue <= endDate) {
    reminders.push({
      id: `reminder_${routine.id}_${nextDue.toISOString().split("T")[0]}`,
      routineId: routine.id,
      petId: routine.petId,
      type: "preventive",
      title:
        routine.productName ||
        gt("generatedUi.preventive.defaultTitle", "Preventive Care"),
      description: preventiveDueDescription(routine.treatmentType),
      scheduledAt: nextDue.toISOString(),
      nextTriggerAt: nextDue.toISOString(),
      status: REMINDER_STATUS.UPCOMING,
      priority: "high",
      timeSensitive: routine.timeSensitive ?? true,
      notificationEnabled: routine.notificationEnabled ?? true,
      relatedTracker: relatedTracker,
      primaryAction,
      completedAt: null,
      snoozedUntil: null,
    });
  }

  return reminders;
}

function generateVaccineReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  const nextDue = routine.nextDue ? new Date(routine.nextDue) : null;

  if (nextDue && nextDue >= now && nextDue <= endDate) {
    reminders.push({
      id: `reminder_${routine.id}_${nextDue.toISOString().split("T")[0]}`,
      routineId: routine.id,
      petId: routine.petId,
      type: "vaccine",
      title: gt("generatedUi.vaccine.title", "{{name}} Due", {
        name: routine.vaccineName || gt("generatedUi.vaccine.defaultTitleName", "Vaccine"),
      }),
      description: gt("generatedUi.timeFor", "Time for {{name}}", {
        name: routine.vaccineName || gt("generatedUi.vaccine.defaultName", "vaccine"),
      }),
      scheduledAt: nextDue.toISOString(),
      nextTriggerAt: nextDue.toISOString(),
      status: REMINDER_STATUS.UPCOMING,
      priority: "high",
      timeSensitive: routine.timeSensitive ?? true,
      notificationEnabled: routine.notificationEnabled ?? true,
      relatedTracker: relatedTracker,
      primaryAction,
      completedAt: null,
      snoozedUntil: null,
    });
  }

  return reminders;
}

function generateVetAppointmentReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];
  // Local calendar day (see generateMedicationReminders) — a UTC parse fired the
  // reminder on the day BEFORE the appointment on UTC-negative devices.
  const appointmentDate = routine.date ? parseLocalDate(routine.date) : null;

  if (appointmentDate && routine.times?.[0]) {
    const [hours, minutes] = routine.times[0].split(":");
    const scheduledTime = new Date(appointmentDate);
    scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

    if (scheduledTime >= now && scheduledTime <= endDate) {
      reminders.push({
        // Durable dismissal key: the calendar date as written on the routine, which is
        // what the previous UTC parse + toISOString produced in every timezone.
        id: `reminder_${routine.id}_${dateOnlyKey(routine.date, appointmentDate)}`,
        routineId: routine.id,
        petId: routine.petId,
        type: "vet_appointment",
        title:
          routine.appointmentTitle ||
          gt("generatedUi.vetAppointment.defaultTitle", "Vet Appointment"),
        description: `${
          routine.clinic || gt("generatedUi.vetAppointment.defaultClinic", "Vet visit")
        } - ${
          routine.reason ||
          gt("generatedUi.vetAppointment.defaultReason", "Appointment")
        }`,
        scheduledAt: scheduledTime.toISOString(),
        nextTriggerAt: scheduledTime.toISOString(),
        status: REMINDER_STATUS.UPCOMING,
        priority: "high",
        timeSensitive: routine.timeSensitive ?? true,
        notificationEnabled: routine.notificationEnabled ?? true,
        relatedTracker: relatedTracker,
        primaryAction,
        completedAt: null,
        snoozedUntil: null,
      });
    }
  }

  return reminders;
}

// =========================================================================
// Medical Care: one reminder per care item
// =========================================================================
function generateMedicalCareReminders(routine, now, endDate) {
  const items = Array.isArray(routine.medicalCareItems)
    ? routine.medicalCareItems
    : [];
  const reminders = [];

  items.forEach((item) => {
    // Skip disabled items, but keep routine-level disabling separate
    if (item.active === false) return;
    if (item.reminderEnabled === false) return;

    const careType = item.type;
    const title = buildMedicalCareTitle(item);
    const description = buildMedicalCareDescription(item);
    const primaryAction = getMedicalCarePrimaryAction(careType);

    const baseFields = {
      routineId: routine.id,
      medicalCareItemId: item.id,
      petId: routine.petId,
      type: "medical_care",
      careType,
      title,
      description,
      status: REMINDER_STATUS.UPCOMING,
      priority: getMedicalCarePriority(careType),
      timeSensitive: item.timeSensitive ?? true,
      notificationEnabled: item.reminderEnabled ?? true,
      relatedTracker: "medical_care",
      primaryAction,
      notes: item.notes || "",
      completedAt: null,
      snoozedUntil: null,
    };

    const frequency = item.frequency;

    // --- HOURLY (every N hours): an intra-day interval series — the same machinery
    // as the wellness hourly cadence. Replaces the per-day dose / once logic. ---
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(item, routine);
      const [h, m] = medicalCareHourlyAnchorTime(item).split(":");
      const anchor = getHourlyAnchor(
        routine,
        item,
        parseInt(h),
        parseInt(m),
        now,
      );
      hourlyOccurrences(anchor, intervalHours, now, endDate, {
        includeEnd: true,
      }).forEach((occ) => {
        reminders.push({
          ...baseFields,
          id: medicalCareHourlyInstanceId(routine.id, item.id, occ),
          scheduledAt: occ.toISOString(),
          nextTriggerAt: occ.toISOString(),
        });
      });
      return;
    }

    // --- Dose-course items: medication, supplement (one or more times per day) ---
    if (careType === "medication" || careType === "supplement") {
      const times = Array.isArray(item.times) ? item.times : [];
      // Local calendar days, not UTC midnight (AUDIT_2026-09 A-12).
      const startDate = parseLocalDate(item.startDate) ?? new Date();
      const itemEndDate = parseLocalDate(item.endDate) ?? endDate;

      // Emit every dose of one cadence day (>= now). Shared by the back-compat
      // daily walk and the recurring-cadence path so the id (a durable dismissal
      // key) is derived identically in both.
      const emitDoseDay = (dayDate) => {
        times.forEach((time, timeIdx) => {
          const [hours, minutes] = time.split(":");
          const scheduledTime = new Date(dayDate);
          scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

          if (scheduledTime >= now) {
            const dateStr = dayDate.toISOString().split("T")[0];
            reminders.push({
              ...baseFields,
              id: `reminder_${routine.id}_${item.id}_${dateStr}_${timeIdx}`,
              scheduledAt: scheduledTime.toISOString(),
              nextTriggerAt: scheduledTime.toISOString(),
            });
          }
        });
      };

      // Back-compat / DAILY: a dose every day across the course window. Kept
      // BYTE-FOR-BYTE (same currentDate walk and bounds as before).
      if (!frequency || frequency === ROUTINE_FREQUENCY.DAILY) {
        let currentDate = new Date(Math.max(now.getTime(), startDate.getTime()));
        currentDate.setHours(0, 0, 0, 0);

        while (currentDate <= endDate && currentDate <= itemEndDate) {
          emitDoseDay(currentDate);
          currentDate.setDate(currentDate.getDate() + 1);
        }
        return;
      }

      // Recurring cadence: gate the dose days by the shared schedule, anchored on
      // the course start, never past the course end or the horizon.
      const anchor = getScheduleAnchor(routine, item, now);
      const rangeStart = new Date(Math.max(now.getTime(), startDate.getTime()));
      const horizonEnd = itemEndDate < endDate ? itemEndDate : endDate;
      medicalCareOccurrences(
        item,
        frequency,
        anchor,
        rangeStart,
        horizonEnd,
      ).forEach((day) => emitDoseDay(day));
      return;
    }

    if (isManualOtherItem(item)) {
      manualOtherInstances(routine, item, now, endDate).forEach(({ id, at }) => {
        if (at >= now && at <= endDate) {
          reminders.push({
            ...baseFields,
            id,
            scheduledAt: at.toISOString(),
            nextTriggerAt: at.toISOString(),
          });
        }
      });
      return;
    }

    // --- Date-based items: vaccine, preventives, other ---
    const nextDueStr = item.nextDue;
    if (!nextDueStr) return;

    const nextDue = new Date(nextDueStr);
    if (isNaN(nextDue.getTime())) return;

    const cadence = datedItemCadence(item);

    // No cadence / ONCE: a single occurrence at nextDue.
    if (!cadence || isOnceFrequency(cadence)) {
      const { id, triggerTime } = onceDatedInstance(routine, item, nextDueStr);

      if (triggerTime >= now && triggerTime <= endDate) {
        reminders.push({
          ...baseFields,
          id,
          scheduledAt: triggerTime.toISOString(),
          nextTriggerAt: triggerTime.toISOString(),
        });
      }
      return;
    }

    // Recurring cadence (daily / weekly / biweekly / month-multiple / weekday /
    // weekend / custom), or the due date alone: occurrences are phase-anchored on
    // nextDue and parsed as a LOCAL date so the schedule is timezone-robust. The
    // vaccine reminder-timing offset shifts each occurrence's trigger off its due
    // date.
    const anchor = parseLocalDate(nextDueStr) || nextDue;
    const offsetDays = dateBasedReminderOffsetDays(item);
    // A "remind N days before due" offset can pull an occurrence just past the
    // horizon into range, so widen the occurrence horizon by that offset and let
    // the emit-time bounds do the precise cut.
    const occHorizon = new Date(endDate);
    occHorizon.setDate(occHorizon.getDate() + Math.max(0, -offsetDays));

    datedItemOccurrences(
      item,
      cadence,
      anchor,
      startOfDay(now),
      occHorizon,
    ).forEach((due) => {
      const nineOClock = new Date(due);
      nineOClock.setDate(nineOClock.getDate() + ringOffsetDays(routine, item, due));
      nineOClock.setHours(9, 0, 0, 0);
      const triggerTime = datedRingTime(item, nineOClock);

      if (triggerTime >= now && triggerTime <= endDate) {
        const dateStr = nineOClock.toISOString().split("T")[0];
        reminders.push({
          ...baseFields,
          id: `reminder_${routine.id}_${item.id}_${dateStr}`,
          scheduledAt: triggerTime.toISOString(),
          nextTriggerAt: triggerTime.toISOString(),
        });
      }
    });
  });

  return reminders;
}

// =========================================================================
// Wellness Check: one reminder per check item
// =========================================================================
function generateWellnessCheckReminders(
  routine,
  now,
  endDate,
  primaryAction,
  relatedTracker,
) {
  const reminders = [];

  // Support both new multi-item format and legacy format
  const wellnessCheckItems =
    routine.wellnessCheckItems && Array.isArray(routine.wellnessCheckItems)
      ? routine.wellnessCheckItems
      : [];

  // Generate reminders for each check item
  wellnessCheckItems.forEach((item, itemIndex) => {
    // Skip if reminders disabled for this item
    if (item.reminderEnabled === false) {
      return;
    }

    const checkType = item.checkType || "general";
    const checkLabel = getWellnessCheckLabel(item);
    const [hours, minutes] = (item.preferredTime || "09:00").split(":");
    const frequency = item.frequency || ROUTINE_FREQUENCY.WEEKLY;
    const preferredDay = item.preferredDay ?? 6;

    // Intra-day HOURLY cadence: step the occurrence series directly instead of
    // walking days. Each occurrence is an independent instance with its own
    // time-bearing id.
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(item, routine);
      const anchor = getHourlyAnchor(
        routine,
        item,
        parseInt(hours),
        parseInt(minutes),
        now,
      );
      hourlyOccurrences(anchor, intervalHours, now, endDate, {
        includeEnd: true,
      }).forEach((occ) => {
        reminders.push({
          id: wellnessInstanceId(routine.id, checkType, itemIndex, occ, frequency),
          routineId: routine.id,
          wellnessCheckItemIndex: itemIndex,
          petId: routine.petId,
          type: "wellness_check",
          checkType,
          title: checkLabel,
          description: getWellnessCheckDescription(item),
          scheduledAt: occ.toISOString(),
          nextTriggerAt: occ.toISOString(),
          status: REMINDER_STATUS.UPCOMING,
          priority: "medium",
          timeSensitive: item.timeSensitive ?? false,
          notificationEnabled: item.reminderEnabled ?? true,
          relatedTracker: getWellnessCheckTracker(checkType),
          primaryAction: getWellnessCheckAction(checkType),
          notes: item.notes || "",
          completedAt: null,
          snoozedUntil: null,
        });
      });
      return;
    }

    // Month-multiple and ONCE cadences match by an anchored date set, not weekday.
    const cadenceDates = buildCadenceDateSet(
      routine,
      item,
      frequency,
      endDate,
      now,
    );
    // weekday / weekend / custom cadences match by a weekday set (null otherwise).
    const activeDays = dayPatternActiveDays(item, frequency);
    // Multi-day weekly/biweekly: explicit days[] (Mon=0); null → legacy single
    // preferredDay path (byte-for-byte). Biweekly "on" weeks anchor on startDate.
    const multiDays = weeklyMultiDays(item, frequency);
    const biweeklyAnchor = multiDays ? getScheduleAnchor(routine, item, now) : null;

    // Never emit before the item's startDate (forward twin of the overdue
    // clamp): daily/weekday/weekly cadences enumerate from `now`, so without this
    // an item starting tomorrow would emit a today (pre-start) occurrence.
    const forwardStart = forwardEnumStart(now, item.startDate);

    let currentDate = new Date(now);
    currentDate.setHours(0, 0, 0, 0);

    // Find next occurrence based on frequency
    while (currentDate <= endDate) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7;
      let shouldSchedule = false;

      if (frequency === ROUTINE_FREQUENCY.DAILY) {
        shouldSchedule = true;
      } else if (
        frequency === ROUTINE_FREQUENCY.WEEKLY ||
        frequency === ROUTINE_FREQUENCY.BIWEEKLY
      ) {
        shouldSchedule = multiDays
          ? multiDays.includes(dayOfWeek) &&
            (frequency === ROUTINE_FREQUENCY.WEEKLY ||
              isBiweeklyOnWeek(currentDate, biweeklyAnchor))
          : dayOfWeek === preferredDay;
      } else if (activeDays) {
        shouldSchedule = activeDays.includes(dayOfWeek);
      } else if (cadenceDates) {
        shouldSchedule = cadenceDates.has(currentDate.getTime());
      }

      if (shouldSchedule) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime >= forwardStart) {
          reminders.push({
            id: wellnessInstanceId(
              routine.id,
              checkType,
              itemIndex,
              currentDate,
              frequency,
            ),
            routineId: routine.id,
            wellnessCheckItemIndex: itemIndex,
            petId: routine.petId,
            type: "wellness_check",
            checkType,
            title: checkLabel,
            description: getWellnessCheckDescription(item),
            scheduledAt: scheduledTime.toISOString(),
            nextTriggerAt: scheduledTime.toISOString(),
            status: REMINDER_STATUS.UPCOMING,
            priority: "medium",
            timeSensitive: item.timeSensitive ?? false,
            notificationEnabled: item.reminderEnabled ?? true,
            relatedTracker: getWellnessCheckTracker(checkType),
            primaryAction: getWellnessCheckAction(checkType),
            notes: item.notes || "",
            completedAt: null,
            snoozedUntil: null,
          });
        }

        // Move to next occurrence based on frequency (month cadences and
        // multi-day weekly/biweekly walk day-by-day; their predicate governs
        // matching)
        if (frequency === ROUTINE_FREQUENCY.WEEKLY && !multiDays) {
          currentDate.setDate(currentDate.getDate() + 7);
        } else if (frequency === ROUTINE_FREQUENCY.BIWEEKLY && !multiDays) {
          currentDate.setDate(currentDate.getDate() + 14);
        } else {
          currentDate.setDate(currentDate.getDate() + 1);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  });

  return reminders;
}

function getWellnessCheckLabel(item) {
  if (item.checkType === "custom" && item.customName) {
    return item.customName;
  }

  const labels = {
    general: "General Check",
    weight: "Weight Check",
    body_condition: "Body Condition Check",
    mobility: "Mobility Check",
    mood_energy: "Mood/Energy Check",
    skin_coat: "Skin/Coat Check",
    appetite_hydration: "Appetite/Hydration Check",
  };
  const english = labels[item.checkType];
  return english
    ? gt(`generatedUi.wellness.label.${item.checkType}`, english)
    : gt("generatedUi.wellness.label.fallback", "Wellness Check");
}

function getWellnessCheckDescription(item) {
  if (item.notes) return item.notes;

  const descriptions = {
    general: "Check your pet's overall health",
    weight: "Log your pet's weight",
    body_condition: "Assess your pet's body condition",
    mobility: "Check your pet's mobility and movement",
    mood_energy: "Check your pet's mood and energy level",
    skin_coat: "Inspect your pet's skin and coat",
    appetite_hydration: "Check your pet's appetite and water intake",
  };
  const english = descriptions[item.checkType];
  return english
    ? gt(`generatedUi.wellness.description.${item.checkType}`, english)
    : gt("generatedUi.wellness.description.fallback", "Complete wellness check");
}

function getWellnessCheckAction(checkType) {
  const actions = {
    weight: "logWeight",
    general: "startCheck",
    body_condition: "startCheck",
    mobility: "startCheck",
    mood_energy: "logCheck",
    skin_coat: "startCheck",
    appetite_hydration: "logCheck",
  };
  return actionLabel(actions[checkType] || "startCheck");
}

function getWellnessCheckTracker(checkType) {
  const trackers = {
    general: "general_check",
    weight: "weight",
    body_condition: "general_check",
    mobility: "mobility",
    mood_energy: "general_check",
    skin_coat: "general_check",
    appetite_hydration: "food_water",
  };
  return trackers[checkType] || "general_check";
}

const SAYS_VACCINE = /\b(vacuna|vacunas|vaccine|vaccines|vaccination|vacunacion)\b/i;

function buildMedicalCareTitle(item) {
  const name = item.name || "";
  switch (item.type) {
    case "medication":
      return name || gt("generatedUi.care.title.medication", "Medication");
    case "supplement":
      return name || gt("generatedUi.care.title.supplement", "Supplement");
    case "vaccine":
      // "Vacuna antirrábica" already says vaccine: "Vacuna Vacuna antirrábica pendiente" read twice (Tats 2026-12-12).
      if (name && SAYS_VACCINE.test(name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) {
        return gt("generatedUi.care.title.named", "{{name}} due", { name });
      }
      return name
        ? gt("generatedUi.care.title.vaccineNamed", "{{name}} vaccine due", { name })
        : gt("generatedUi.care.title.vaccine", "Vaccine due");
    case "flea_tick":
      return name
        ? gt("generatedUi.care.title.named", "{{name}} due", { name })
        : gt("generatedUi.care.title.fleaTick", "Flea/tick prevention due");
    case "deworming":
      return name
        ? gt("generatedUi.care.title.named", "{{name}} due", { name })
        : gt("generatedUi.care.title.deworming", "Deworming due");
    case "heartworm":
      return name
        ? gt("generatedUi.care.title.named", "{{name}} due", { name })
        : gt("generatedUi.care.title.heartworm", "Heartworm prevention due");
    case "other":
      return name || gt("generatedUi.care.title.other", "Medical care");
    default:
      return name || gt("generatedUi.care.title.other", "Medical care");
  }
}

function buildMedicalCareDescription(item) {
  switch (item.type) {
    case "medication": {
      const parts = [];
      if (item.dose) parts.push(item.dose);
      if (item.instructions) parts.push(item.instructions);
      return (
        parts.join(" · ") || gt("generatedUi.care.description.medication", "Medication due")
      );
    }
    case "supplement": {
      const parts = [];
      if (item.dose) parts.push(item.dose);
      if (item.timingMode === "linked" && item.linkedMeal) {
        const map = {
          breakfast: gt("generatedUi.care.description.withBreakfast", "With breakfast"),
          dinner: gt("generatedUi.care.description.withDinner", "With dinner"),
          meal: gt("generatedUi.care.description.withMeal", "With meal"),
        };
        parts.push(map[item.linkedMeal] || map.meal);
      }
      if (item.instructions) parts.push(item.instructions);
      return (
        parts.join(" · ") || gt("generatedUi.care.description.supplement", "Supplement due")
      );
    }
    case "vaccine":
      return item.nextDue
        ? gt("generatedUi.care.description.dueDate", "Due {{date}}", {
            date: formatShortDate(item.nextDue),
          })
        : gt("generatedUi.care.description.vaccine", "Vaccine due");
    case "flea_tick":
      return gt("generatedUi.care.description.fleaTick", "Flea/tick prevention");
    case "deworming":
      return gt("generatedUi.care.description.deworming", "Deworming");
    case "heartworm":
      return gt("generatedUi.care.description.heartworm", "Heartworm prevention");
    // A generic preventive item (seeded and older rows) is not a medical visit: say "Preventive care due",
    // not the catch-all "Medical care due".
    case "preventive":
      return gt("generatedUi.care.description.preventive", "Preventive care due");
    case "other":
      return item.description || gt("generatedUi.care.description.other", "Care due");
    default:
      return gt("generatedUi.care.description.default", "Medical care due");
  }
}

function getMedicalCarePrimaryAction(careType) {
  switch (careType) {
    case "medication":
    case "supplement":
    case "flea_tick":
    case "deworming":
    case "heartworm":
      return actionLabel("markGiven");
    case "vaccine":
      return actionLabel("addVetRecord");
    case "other":
      return actionLabel("markCompleted");
    default:
      return actionLabel("done");
  }
}

function getMedicalCarePriority(careType) {
  if (careType === "medication" || careType === "vaccine") return "high";
  return "medium";
}

function formatShortDate(dateStr) {
  return formatDisplayDate(dateStr) || dateStr;
}

// =========================================================================
// Month-multiple cadences — MONTHLY / EVERY_3_MONTHS / EVERY_6_MONTHS / YEARLY
// are DATE-ANCHORED: instances fire on the day-of-month of the routine's true
// start date, stepping +1/+3/+6/+12 calendar months from that start — never
// from "now" or a lookback-window start, so the phase is stable no matter when
// generation runs. Month overflow clamps to the last day of the target month
// (an anchor on the 31st fires Feb 28/29, Apr 30, …; it never rolls into the
// next month).
// =========================================================================
const MONTH_CADENCE_STEPS = {
  [ROUTINE_FREQUENCY.MONTHLY]: 1,
  [ROUTINE_FREQUENCY.EVERY_3_MONTHS]: 3,
  [ROUTINE_FREQUENCY.EVERY_6_MONTHS]: 6,
  [ROUTINE_FREQUENCY.YEARLY]: 12,
};

export function isMonthCadenceFrequency(frequency) {
  return frequency in MONTH_CADENCE_STEPS;
}

// Non-repeating cadence — fires exactly once at the routine's scheduled
// date+time and never recurs (iOS "Never").
export function isOnceFrequency(frequency) {
  return frequency === ROUTINE_FREQUENCY.ONCE;
}

// Intra-day interval cadence — fires every `intervalHours` hours from the start
// anchor (iOS "Hourly"). The only cadence with multiple occurrences per day, so
// its instance ids carry the occurrence time (see wellnessInstanceId).
export function isHourlyFrequency(frequency) {
  return frequency === ROUTINE_FREQUENCY.HOURLY;
}

// Instance id for a wellness-check occurrence. Non-intra-day cadences keep the
// locked `reminder_<routine>_<checkType>_<itemIndex>_<dateStr>` form
// byte-for-byte (the durable dismissal key). The HOURLY cadence appends the
// occurrence's local time (`_HHMM`) so sibling occurrences on the same day get
// distinct, deterministic ids — see the id-convention block above.
function wellnessInstanceId(routineId, checkType, itemIndex, occurrence, frequency) {
  const dateStr = startOfDay(occurrence).toISOString().split("T")[0];
  const base = `reminder_${routineId}_${checkType}_${itemIndex}_${dateStr}`;
  if (!isHourlyFrequency(frequency)) return base;
  const hh = String(occurrence.getHours()).padStart(2, "0");
  const mm = String(occurrence.getMinutes()).padStart(2, "0");
  return `${base}_${hh}${mm}`;
}

// Date-only strings ("YYYY-MM-DD", the app's canonical date format) must parse
// as LOCAL dates — new Date("2026-01-31") is UTC midnight, which is Jan 30 in
// UTC- timezones and would shift the day-of-month anchor.
function parseLocalDate(value) {
  if (value == null || value === "") return null;
  if (typeof value === "string") {
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// The "YYYY-MM-DD" segment used in durable reminder ids. For a date-only string it is the
// string itself (exactly what `new Date(str).toISOString()` used to yield in every
// timezone); for any other input it falls back to the UTC date of the parsed instant.
function dateOnlyKey(value, parsed) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return parsed.toISOString().split("T")[0];
}

// The anchor is the schedule's true start: the item/schedule-level startDate
// when present, else the routine-level startDate, else the routine's
// createdAt. A routine with none of these (being created right now) anchors
// at `fallback` (the generation clock). Shared by the month-multiple and ONCE
// cadence families — both fire on the day-of-month of this true start.
function getScheduleAnchor(routine, item, fallback) {
  for (const candidate of [
    item?.startDate,
    routine?.startDate,
    routine?.createdAt,
  ]) {
    if (!candidate) continue;
    const parsed = parseLocalDate(candidate);
    if (parsed) return parsed;
  }
  return new Date(fallback);
}

// Local-midnight date of the nth occurrence (anchor month + n*step). If the
// anchor day exceeds the target month's length, clamp to that month's last day.
function monthCadenceOccurrence(anchor, stepMonths, n) {
  const month = anchor.getMonth() + n * stepMonths;
  const lastDay = new Date(anchor.getFullYear(), month + 1, 0).getDate();
  return new Date(
    anchor.getFullYear(),
    month,
    Math.min(anchor.getDate(), lastDay),
  );
}

// Set of local-midnight time values for every occurrence up to rangeEnd. The
// generators' day-walk loops (forward AND overdue) use this as their day-match
// predicate, so both enumerate the identical schedule.
function buildMonthCadenceDates(routine, item, frequency, rangeEnd, fallback) {
  const stepMonths = MONTH_CADENCE_STEPS[frequency];
  const anchor = getScheduleAnchor(routine, item, fallback);
  anchor.setHours(0, 0, 0, 0);
  const dates = new Set();
  for (let n = 0; ; n++) {
    const occurrence = monthCadenceOccurrence(anchor, stepMonths, n);
    if (occurrence > rangeEnd) break;
    dates.add(occurrence.getTime());
  }
  return dates;
}

// Single local-midnight date for a non-repeating (ONCE) schedule: the anchor's
// own day. Returned as a one-element Set so the generators' day-walk loops
// consume it with the identical date-membership predicate they use for the
// month-multiple family — guaranteeing EXACTLY ONE instance with no recurrence.
function buildOnceDate(routine, item, fallback) {
  const anchor = getScheduleAnchor(routine, item, fallback);
  anchor.setHours(0, 0, 0, 0);
  return new Set([anchor.getTime()]);
}

// Cadences whose schedule is an explicit set of local-midnight dates (rather
// than a weekday match): the month-multiple family and the non-repeating ONCE
// value. One builder serves every forward/overdue call site, so both paths
// enumerate the identical schedule. Returns null for weekday/day-pattern
// cadences, which the callers match by day-of-week instead.
function buildCadenceDateSet(routine, item, frequency, rangeEnd, fallback) {
  if (isMonthCadenceFrequency(frequency)) {
    return buildMonthCadenceDates(routine, item, frequency, rangeEnd, fallback);
  }
  if (isOnceFrequency(frequency)) {
    return buildOnceDate(routine, item, fallback);
  }
  return null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Weekday set (Mon=0) for a day-pattern cadence; null means the cadence is not a
// day pattern (the caller matches it another way — e.g. DAILY every day, or a
// weekday/date-set match). Mirrors getMealActiveDays so the patterns match the
// rest of the app. Shared by every item-driven generator path.
function dayPatternActiveDays(item, frequency) {
  if (frequency === ROUTINE_FREQUENCY.WEEKDAYS) return [0, 1, 2, 3, 4];
  if (frequency === ROUTINE_FREQUENCY.WEEKENDS) return [5, 6];
  if (frequency === ROUTINE_FREQUENCY.CUSTOM) {
    return Array.isArray(item.days) ? item.days : [0, 1, 2, 3, 4, 5, 6];
  }
  return null;
}

// =========================================================================
// Multi-day WEEKLY / BIWEEKLY — an item may fire on several weekdays per
// (on-)week via an explicit days[] (Mon=0), e.g. "every Wed and Fri". This is
// purely ADDITIVE and gated on a non-empty days[]: when days[] is absent the
// callers keep their locked single-`preferredDay` path BYTE-FOR-BYTE (same
// instances + ids), so existing weekly/biweekly routines are untouched. No
// existing weekly/biweekly schedule item persists a multi-element days[] (the
// modals only ever wrote preferredDay), so the fallback is exhaustive for stored
// data. Biweekly "on" weeks are anchored on the schedule's startDate (via
// getScheduleAnchor), matching the month-multiple / hourly / once anchor.
// =========================================================================

// Selected weekdays (Mon=0) for a multi-day weekly/biweekly item, or null to use
// the legacy single-preferredDay path. Only weekly/biweekly with a non-empty
// days[] opt in; every other cadence returns null and is matched elsewhere.
function weeklyMultiDays(item, frequency) {
  if (
    frequency !== ROUTINE_FREQUENCY.WEEKLY &&
    frequency !== ROUTINE_FREQUENCY.BIWEEKLY
  ) {
    return null;
  }
  return Array.isArray(item?.days) && item.days.length ? item.days : null;
}

// Local-midnight Monday (Mon=0) of the week containing `date`.
function startOfWeekMonday(date) {
  const d = startOfDay(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

// Whether `date` lands in a biweekly "on" week: the week containing `anchor` is
// on (week 0), every other week after/before it is on. The whole-week delta uses
// Math.round so a DST hour can't skew the parity. Weekday-independent — every
// selected day in an on-week fires together.
function isBiweeklyOnWeek(date, anchor) {
  const weeks = Math.round(
    (startOfWeekMonday(date).getTime() - startOfWeekMonday(anchor).getTime()) /
      (7 * MS_PER_DAY),
  );
  return (((weeks % 2) + 2) % 2) === 0;
}

// Occurrence dates (local midnight) of a recurring medical-care schedule within
// [rangeStart, rangeEnd] inclusive, phase-anchored at `anchor` (the item's due
// date). One generator serves both the forward and overdue paths so they
// enumerate the identical schedule. Month-multiple cadences step off the anchor's
// day-of-month (clamped to short months); weekly/biweekly hold the anchor's
// weekday + week phase; the day patterns (daily/weekday/weekend/custom) match by
// weekday across the range. The anchor may sit in the future (a not-yet-due
// item), so month cadences walk their index backward to reach rangeStart.
function medicalCareOccurrences(item, frequency, anchor, rangeStart, rangeEnd) {
  const out = [];
  const start = startOfDay(rangeStart);
  if (rangeEnd < start) return out;
  const anchorDay = startOfDay(anchor);

  // Once ("just today's dose"): the item's Date alone, when it falls in the range. Without this a Once dose course
  // fell through to the day-pattern walk below and rang every day.
  if (isOnceFrequency(frequency)) {
    return anchorDay >= start && anchorDay <= rangeEnd ? [anchorDay] : out;
  }

  if (isMonthCadenceFrequency(frequency)) {
    const step = MONTH_CADENCE_STEPS[frequency];
    let n = 0;
    while (monthCadenceOccurrence(anchorDay, step, n - 1) >= start) n--;
    while (monthCadenceOccurrence(anchorDay, step, n) < start) n++;
    for (; ; n++) {
      const occ = monthCadenceOccurrence(anchorDay, step, n);
      if (occ > rangeEnd) break;
      out.push(occ);
    }
    return out;
  }

  // Multi-day weekly/biweekly opt-in: a non-empty days[] (Mon=0) makes the item
  // fire on EVERY selected weekday rather than the single anchor weekday. Gated
  // on weeklyMultiDays so the legacy single-preferredDay path stays byte-for-byte
  // when days[] is absent/empty — same contract as the date-based recurring path.
  const multiDays = weeklyMultiDays(item, frequency);
  const stepDays =
    frequency === ROUTINE_FREQUENCY.WEEKLY
      ? 7
      : frequency === ROUTINE_FREQUENCY.BIWEEKLY
        ? 14
        : 0;
  const activeDays = stepDays ? null : dayPatternActiveDays(item, frequency);

  for (
    let cur = new Date(start);
    cur <= rangeEnd;
    cur.setDate(cur.getDate() + 1)
  ) {
    let match;
    if (multiDays) {
      // Fire on each selected weekday; biweekly restricts to "on" weeks whose
      // parity is anchored on the schedule's start (isBiweeklyOnWeek).
      const dow = (cur.getDay() + 6) % 7;
      match =
        multiDays.includes(dow) &&
        (frequency === ROUTINE_FREQUENCY.WEEKLY ||
          isBiweeklyOnWeek(cur, anchorDay));
    } else if (stepDays) {
      // Whole-day delta from the anchor (Math.round absorbs any DST hour); a
      // multiple of the step lands on the anchor's weekday and week phase.
      const diff = Math.round((cur.getTime() - anchorDay.getTime()) / MS_PER_DAY);
      match = diff % stepDays === 0;
    } else {
      const dow = (cur.getDay() + 6) % 7;
      match = !activeDays || activeDays.includes(dow);
    }
    if (match) out.push(new Date(cur));
  }
  return out;
}

// Vaccine "remind me before due" offset in days (≤ 0). Date-based medical items
// fire at this offset from the due date; everything else fires on the due date.
const VACCINE_REMINDER_OFFSETS = { on_due: 0, "1w": -7, "2w": -14, "1m": -30 };

function dateBasedReminderOffsetDays(item) {
  if (item.type === "vaccine" && item.reminderTiming) {
    return VACCINE_REMINDER_OFFSETS[item.reminderTiming] ?? 0;
  }
  return 0;
}

// =========================================================================
// A vaccine's "remind me before" moment can already be over when its schedule is
// saved (added, or re-dated, inside that window). That occurrence rings on its due
// day instead, or it would never ring; Quick add saves "on_due" in the same case.
// The save time is the latest of: the routine's creation, the time in the item's id
// (`mc_<ms>_…`) and the form's `scheduleSavedAt`.
// =========================================================================
function itemSavedAt(routine, item) {
  const times = [
    routine.createdAt,
    item.scheduleSavedAt,
    Number(/^mc_(\d+)_/.exec(item.id)?.[1]),
  ]
    .map((value) => new Date(value || NaN).getTime())
    .filter(Number.isFinite);
  return Math.max(0, ...times);
}

// Days to move one occurrence off its due day: the vaccine lead, or 0 when that
// 09:00 had already passed at the save.
function ringOffsetDays(routine, item, due) {
  const offsetDays = dateBasedReminderOffsetDays(item);
  if (!offsetDays) return 0;
  const leadAt = new Date(due);
  leadAt.setDate(leadAt.getDate() + offsetDays);
  leadAt.setHours(9, 0, 0, 0);
  return leadAt.getTime() < itemSavedAt(routine, item) ? 0 : offsetDays;
}

// =========================================================================
// What a DATED medical-care item (vaccine / preventive / other) really repeats
// on. The manual forms have saved values `frequency` alone does not describe, and
// routines holding them already exist, so they are interpreted here at read time:
//   • flea/tick, deworming and heartworm: the form's "Repeat interval" is saved
//     as `repeatInterval`, while `frequency` stays on the "daily" item default.
//     "custom" comes with no interval, so only the due date itself can fire.
//   • vaccine: the form has no repeat control, so "daily" is the untouched
//     default. A daily repeat someone chose also has `repeatInterval: "daily"`.
//   • "Other": the form's "One time" is saved as "one_time".
// =========================================================================
const PREVENTIVE_CARE_TYPES = new Set(["flea_tick", "deworming", "heartworm"]);

// One occurrence on the due date, with the same id the recurring cadences give
// that day, so earlier dismissals and "given" logs for it still match. Computed
// only; never stored.
const DUE_DATE_ONLY = "due_date_only";

function datedItemCadence(item) {
  if (PREVENTIVE_CARE_TYPES.has(item.type) && item.repeatInterval) {
    return item.repeatInterval === "custom" ? DUE_DATE_ONLY : item.repeatInterval;
  }
  if (
    item.type === "vaccine" &&
    item.frequency === ROUTINE_FREQUENCY.DAILY &&
    item.repeatInterval !== ROUTINE_FREQUENCY.DAILY
  ) {
    return DUE_DATE_ONLY;
  }
  // "Custom" asks for no interval, so a dated "Other" item rings once, as a manual one does.
  if (isDatedOtherItem(item) && item.frequency === ROUTINE_FREQUENCY.CUSTOM) {
    return DUE_DATE_ONLY;
  }
  return item.frequency === "one_time" ? DUE_DATE_ONLY : item.frequency;
}

function datedItemOccurrences(item, cadence, anchor, rangeStart, rangeEnd) {
  if (cadence === DUE_DATE_ONLY) return [startOfDay(anchor)];
  // A dated "Other" item never rings before its due date, the date its form shows.
  const from = isDatedOtherItem(item) && anchor > rangeStart ? anchor : rangeStart;
  return medicalCareOccurrences(item, cadence, anchor, from, rangeEnd);
}

// =========================================================================
// An "Other" item with a due date is what Quick add saves (the manual form sets
// none, see below). It rings at its chosen time (`times[0]`); every other dated
// item rings at 09:00. The id's date is still taken from the 09:00 instant, so
// changing the time never changes a reminder's id.
// =========================================================================
function isDatedOtherItem(item) {
  return item.type === "other" && !!item.nextDue;
}

function datedRingTime(item, nineOClock) {
  if (!isDatedOtherItem(item) || !item.times?.[0]) return nineOClock;
  const [hours, minutes] = item.times[0].split(":");
  const at = new Date(nineOClock);
  at.setHours(parseInt(hours), parseInt(minutes), 0, 0);
  return at;
}

// The single instance of a no-cadence / ONCE item: its ring time on the LOCAL due
// day, shifted by the vaccine lead (see ringOffsetDays). The id is a durable dismissal key, so it keeps
// the value shipped builds derived from the UTC-parsed nextDue (the previous day's
// date west of UTC) even though the reminder now fires on the due day.
function onceDatedInstance(routine, item, nextDueStr) {
  const due = parseLocalDate(nextDueStr);
  const offsetDays = ringOffsetDays(routine, item, due);
  const triggerOn = (day) => {
    const t = new Date(day);
    t.setDate(t.getDate() + offsetDays);
    t.setHours(9, 0, 0, 0);
    return t;
  };
  const keyDate = triggerOn(new Date(nextDueStr)).toISOString().split("T")[0];
  return {
    id: `reminder_${routine.id}_${item.id}_${keyDate}`,
    triggerTime: datedRingTime(item, triggerOn(due)),
  };
}

// =========================================================================
// "Other" items from the manual form have no due date: the chosen day
// (`startDate`), time (`times[0]`) and repeat (`frequency`) are the schedule.
// The form stamps `scheduleSavedAt`. Items saved before these could ring have no
// stamp, and their daily ones (the preselected choice) stay silent until saved
// again. "Custom" asks for no interval, so like "One time" it fires once.
// =========================================================================
function isManualOtherItem(item) {
  return item.type === "other" && !item.nextDue;
}

function manualOtherInstances(routine, item, rangeStart, rangeEnd) {
  const first = parseLocalDate(item.startDate);
  const frequency = item.frequency || ROUTINE_FREQUENCY.DAILY;
  if (!first) return [];
  if (frequency === ROUTINE_FREQUENCY.DAILY && !item.scheduleSavedAt) return [];

  const from = startOfDay(rangeStart > first ? rangeStart : first);
  const once =
    frequency === "one_time" ||
    frequency === ROUTINE_FREQUENCY.CUSTOM ||
    isOnceFrequency(frequency);
  const days = once
    ? [first].filter((day) => day >= from && day <= rangeEnd)
    : medicalCareOccurrences(item, frequency, first, from, rangeEnd);

  const [hours, minutes] = (item.times?.[0] || "09:00").split(":");
  return days.map((day) => {
    const at = new Date(day);
    at.setHours(parseInt(hours), parseInt(minutes), 0, 0);
    // Dated from local midnight, per the instance id convention above.
    const dateStr = day.toISOString().split("T")[0];
    return { id: `reminder_${routine.id}_${item.id}_${dateStr}`, at };
  });
}

// Time-of-day anchor for an hourly medical-care item: an explicit preferredTime,
// else the first scheduled dose time, else the date-based default (09:00).
function medicalCareHourlyAnchorTime(item) {
  if (item.preferredTime) return item.preferredTime;
  if (Array.isArray(item.times) && item.times[0]) return item.times[0];
  return "09:00";
}

// The `HHMM` local-time fragment appended to a date-only base id for HOURLY
// occurrences (the only cadence with sibling occurrences within a day).
function hourlyIdSuffix(occurrence) {
  const hh = String(occurrence.getHours()).padStart(2, "0");
  const mm = String(occurrence.getMinutes()).padStart(2, "0");
  return `${hh}${mm}`;
}

// Hourly medical-care instance id — the locked `_HHMM` intra-day suffix, keyed on
// the item id like every other medical-care id.
function medicalCareHourlyInstanceId(routineId, itemId, occurrence) {
  const dateStr = startOfDay(occurrence).toISOString().split("T")[0];
  return `reminder_${routineId}_${itemId}_${dateStr}_${hourlyIdSuffix(occurrence)}`;
}

// =========================================================================
// Intra-day interval cadence — HOURLY fires every `intervalHours` hours from
// the schedule's start anchor datetime (anchor day-of-month at the preferred
// time-of-day), e.g. interval 4 + start 08:00 → 08:00, 12:00, 16:00, 20:00,
// 00:00(+1d), … Unlike the once-per-day cadences this enumerates DATETIMES, not
// a set of local-midnight dates, so each occurrence is an independent instance
// with its own time-bearing id (see wellnessInstanceId).
// =========================================================================

// Safe default when intervalHours is absent or invalid. The UI always sets it;
// 4h keeps a never-configured routine to a sane 6 occurrences/day.
const DEFAULT_INTERVAL_HOURS = 4;

// Hours between occurrences, read from the item then the routine config. Coerces
// to a positive integer; anything missing/invalid falls back to the safe default.
function resolveIntervalHours(item, routine) {
  const raw = item?.intervalHours ?? routine?.intervalHours;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_INTERVAL_HOURS;
}

// Every occurrence datetime of an hourly cadence within a range. Stepping is
// anchored to `anchor` and INDEXED (anchor + n*step) rather than accumulated, so
// it never drifts and the index fast-forward keeps it bounded to the range no
// matter how old the anchor is. `includeEnd` admits rangeEnd itself (forward
// uses the inclusive horizon end; overdue excludes "now").
function hourlyOccurrences(anchor, intervalHours, rangeStart, rangeEnd, { includeEnd }) {
  const stepMs = intervalHours * 60 * 60 * 1000;
  const out = [];
  let n = Math.max(
    0,
    Math.ceil((rangeStart.getTime() - anchor.getTime()) / stepMs),
  );
  for (;;) {
    const occ = new Date(anchor.getTime() + n * stepMs);
    if (includeEnd ? occ > rangeEnd : occ >= rangeEnd) break;
    if (occ >= rangeStart) out.push(occ);
    n++;
  }
  return out;
}

// Start anchor datetime for an hourly schedule: the cadence anchor's day at the
// preferred hour:minute. Shared by the forward and overdue paths so both step
// the identical occurrence series.
function getHourlyAnchor(routine, item, hours, minutes, fallback) {
  const anchor = getScheduleAnchor(routine, item, fallback);
  anchor.setHours(hours, minutes, 0, 0);
  return anchor;
}

// Helper: Get active days for a routine
function getActiveDays(routine) {
  if (routine.frequency === ROUTINE_FREQUENCY.DAILY) {
    return [0, 1, 2, 3, 4, 5, 6]; // All days
  } else if (routine.frequency === ROUTINE_FREQUENCY.WEEKDAYS) {
    return [0, 1, 2, 3, 4]; // Mon-Fri
  } else if (routine.frequency === ROUTINE_FREQUENCY.WEEKENDS) {
    return [5, 6]; // Sat-Sun
  } else if (routine.frequency === ROUTINE_FREQUENCY.CUSTOM) {
    return routine.days || [0, 1, 2, 3, 4, 5, 6];
  }
  return [0, 1, 2, 3, 4, 5, 6];
}

// Helper: Get active days for a specific meal
function getMealActiveDays(meal) {
  const frequency = meal.frequency || ROUTINE_FREQUENCY.DAILY;

  if (frequency === ROUTINE_FREQUENCY.DAILY) {
    return [0, 1, 2, 3, 4, 5, 6]; // All days
  } else if (frequency === ROUTINE_FREQUENCY.WEEKDAYS) {
    return [0, 1, 2, 3, 4]; // Mon-Fri
  } else if (frequency === ROUTINE_FREQUENCY.WEEKENDS) {
    return [5, 6]; // Sat-Sun
  } else if (frequency === ROUTINE_FREQUENCY.CUSTOM) {
    return meal.days || [0, 1, 2, 3, 4, 5, 6];
  }
  return [0, 1, 2, 3, 4, 5, 6];
}

// Helper: Get active days for a specific walk
function getWalkActiveDays(walk) {
  const frequency = walk.frequency || ROUTINE_FREQUENCY.DAILY;

  if (frequency === ROUTINE_FREQUENCY.DAILY) {
    return [0, 1, 2, 3, 4, 5, 6]; // All days
  } else if (frequency === ROUTINE_FREQUENCY.WEEKDAYS) {
    return [0, 1, 2, 3, 4]; // Mon-Fri
  } else if (frequency === ROUTINE_FREQUENCY.WEEKENDS) {
    return [5, 6]; // Sat-Sun
  } else if (frequency === ROUTINE_FREQUENCY.CUSTOM) {
    return walk.days || [0, 1, 2, 3, 4, 5, 6];
  }
  return [0, 1, 2, 3, 4, 5, 6];
}

// Helper: Get primary action for routine type
function getPrimaryActionForRoutineType(type) {
  const actions = {
    [ROUTINE_TYPES.FEEDING]: "logFood",
    [ROUTINE_TYPES.WALK]: "startWalk",
    [ROUTINE_TYPES.MEDICATION]: "markGiven",
    [ROUTINE_TYPES.PHOTO_CHECK]: "takePhoto",
    [ROUTINE_TYPES.GENERAL_CHECK]: "startCheck",
    [ROUTINE_TYPES.WEIGHT_CHECK]: "logWeight",
    [ROUTINE_TYPES.WELLNESS_CHECK]: "startCheck",
    [ROUTINE_TYPES.PREVENTIVE]: "markGiven",
    [ROUTINE_TYPES.VACCINE]: "viewVaccineRecord",
    [ROUTINE_TYPES.VET_APPOINTMENT]: "prepareVetSummary",
    [ROUTINE_TYPES.MEDICAL_CARE]: "markGiven",
  };
  return actionLabel(actions[type] || "done");
}

// Preventive-care reminder description ("Flea prevention due"). The treatment-type id comes from
// the routine; only the wording is localized.
const PREVENTIVE_TYPES = ["flea", "tick", "worm", "heartworm", "other"];
function preventiveDueDescription(treatmentType) {
  const raw = typeof treatmentType === "string" ? treatmentType : "";
  const english = `${raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "Treatment"} prevention due`;
  if (PREVENTIVE_TYPES.includes(raw)) {
    return gt(`generatedUi.preventive.description.${raw}`, english);
  }
  if (!raw) {
    return gt("generatedUi.preventive.description.other", english);
  }
  return gt("generatedUi.preventive.description.generic", "{{type}} prevention due", {
    type: raw.charAt(0).toUpperCase() + raw.slice(1),
  });
}

// Helper: Get related tracker for routine type
function getRelatedTrackerForRoutineType(type) {
  const trackers = {
    [ROUTINE_TYPES.FEEDING]: "feeding",
    [ROUTINE_TYPES.WALK]: "walk",
    [ROUTINE_TYPES.MEDICATION]: "medication",
    [ROUTINE_TYPES.PHOTO_CHECK]: "photo_check",
    [ROUTINE_TYPES.GENERAL_CHECK]: "general_check",
    [ROUTINE_TYPES.WEIGHT_CHECK]: "weight",
    [ROUTINE_TYPES.WELLNESS_CHECK]: "wellness_check",
    [ROUTINE_TYPES.PREVENTIVE]: "preventive",
    [ROUTINE_TYPES.VACCINE]: "vaccine",
    [ROUTINE_TYPES.VET_APPOINTMENT]: "vet_appointment",
    [ROUTINE_TYPES.MEDICAL_CARE]: "medical_care",
  };
  return trackers[type] || null;
}

// =========================================================================
// Overdue enumeration — ADDITIVE sibling of generateRemindersFromRoutine.
//
// The locked default generator above emits future-only instances
// (scheduledTime >= now), so a past-due instance can never be re-emitted after a
// reload/restart. For the PERSISTENT reminder types — wellness check, medical
// care, photo check — "overdue" must carry across days and survive restart until
// the instance is resolved (logged) or dismissed. This function enumerates the
// PAST scheduled instances for those types within a bounded lookback window so the
// Today screen can reconcile them against the DB.
//
// It deliberately mirrors the schedule math of the locked generators (reusing the
// same item/label/id helpers so the emitted reminder shape and id are identical),
// rather than refactoring them to share code — the generator contract is locked +
// tested. The only differences are: the time window is [windowStart, now) instead
// of [now, endDate], and the emitted status is OVERDUE.
//
// Bounds: instances older than `lookbackDays` age out of Overdue silently. Note
// that biweekly cadence is phase-anchored to the window start here; daily and
// weekly (the common cases) are exact, and the month-multiple family (monthly/
// every 3/6 months/yearly) is anchored to the routine's true start date via the
// shared month-cadence date set. Feeding/Walk are intentionally NOT
// enumerated — they are today-only/transient (handled separately).
// =========================================================================
export function generateOverdueInstances(
  rawRoutine,
  { lookbackDays = 30, now = new Date() } = {},
) {
  const routine = normalizeRoutineShape(rawRoutine);
  assertCadenceHonored(routine);
  if (
    !routine ||
    isRoutineDeleted(routine) ||
    !routine.isActive ||
    !routine.notificationEnabled
  ) {
    return [];
  }

  const windowStart = new Date(now);
  windowStart.setDate(windowStart.getDate() - lookbackDays);
  windowStart.setHours(0, 0, 0, 0);

  switch (routine.type) {
    case ROUTINE_TYPES.WELLNESS_CHECK:
      return generateOverdueWellnessChecks(routine, now, windowStart);
    case ROUTINE_TYPES.MEDICAL_CARE:
      return generateOverdueMedicalCare(routine, now, windowStart);
    case ROUTINE_TYPES.PHOTO_CHECK:
      return generateOverduePhotoChecks(routine, now, windowStart);
    default:
      return [];
  }
}

// Step `currentDate` forward by one cadence period, matching the locked
// generators. Month-multiple cadences never reach this — they walk day-by-day
// against the anchored month-cadence date set.
function advanceByFrequency(currentDate, frequency) {
  if (frequency === ROUTINE_FREQUENCY.WEEKLY) {
    currentDate.setDate(currentDate.getDate() + 7);
  } else if (frequency === ROUTINE_FREQUENCY.BIWEEKLY) {
    currentDate.setDate(currentDate.getDate() + 14);
  } else {
    currentDate.setDate(currentDate.getDate() + 1);
  }
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

// Effective enumeration start for overdue instances: never before the lookback
// window, never before the routine was created, never before the item's own start.
// You can't have missed a reminder that didn't exist yet — without this clamp a
// freshly-created routine backfills a full window of phantom OVERDUE instances.
// Returns a precise timestamp (not floored) so the creation-day, pre-creation-time
// occurrence is also excluded.
//
// Exception: an item saved as owed NOW (`dueImmediately`, onboarding's "Still needs doing") was missed before it was
// saved, so its due day is NOT clamped to the save moment — only to the lookback window and the item's own start
// day. Without it, such an item saved after its 09:00 would not show in Health → Today until its next repeat
// (a year later for a vaccine). Opt-in per item: every other routine is clamped exactly as before.
//
// The item's startDate is a calendar day ("YYYY-MM-DD"): it is read as LOCAL midnight (parseLocalDate). Read as UTC
// midnight it began the course at 21:00 the evening BEFORE in Argentina (UTC-3), so a 22:00 dose of a course starting
// tomorrow was listed as missed on the day before it began.
//
// `sinceScheduleSaved` (recurring wellness checks, dose courses and photo checks): past instances are re-derived from TODAY's
// schedule, so a schedule changed later (weekly → daily, a second dose time added, reminders switched back on) used
// to fill Overdue with every past day of the window under a schedule that did not exist then ("Vencidos (30)"). The
// form stamps `scheduleSavedAt` when the schedule changes; nothing from before THAT DAY is listed. The day itself is
// kept whole, so today's occurrence at the new time still shows once it passes.
// Resuming a paused routine stamps the same field (utils/routineResume), so the paused days are not listed either.
function clampOverdueStart(windowStart, routine, item, { sinceScheduleSaved = false } = {}) {
  let start = windowStart.getTime();
  const raise = (date) => {
    const t = date ? date.getTime() : NaN;
    if (!Number.isNaN(t) && t > start) start = t;
  };
  if (!item?.dueImmediately && routine?.createdAt) raise(new Date(routine.createdAt));
  raise(parseLocalDate(item?.startDate));
  if (sinceScheduleSaved && !item?.dueImmediately && item?.scheduleSavedAt) {
    const saved = new Date(item.scheduleSavedAt);
    if (!Number.isNaN(saved.getTime())) raise(startOfDay(saved));
  }
  return new Date(start);
}

// Forward twin of clampOverdueStart: the floor the FORWARD generators enumerate
// from, so a schedule/item that starts on a future day emits no occurrence
// before its startDate. First occurrence = max(now, startDate). When startDate
// is absent, today, or in the past the floor is `now` — byte-for-byte as before.
// startDate is parsed as a LOCAL day (parseLocalDate) and compared at day
// granularity, so a date-only value can't trip the UTC-midnight off-by-one and
// the start-day's own occurrence is admitted.
function forwardEnumStart(now, startDate) {
  const parsed = startDate ? parseLocalDate(startDate) : null;
  if (parsed) {
    const startDay = startOfDay(parsed);
    if (startDay.getTime() > startOfDay(now).getTime()) return startDay;
  }
  return now;
}

function generateOverdueWellnessChecks(routine, now, windowStart) {
  const reminders = [];
  const wellnessCheckItems = Array.isArray(routine.wellnessCheckItems)
    ? routine.wellnessCheckItems
    : [];

  wellnessCheckItems.forEach((item, itemIndex) => {
    if (item.reminderEnabled === false) return;

    const checkType = item.checkType || "general";
    const checkLabel = getWellnessCheckLabel(item);
    const [hours, minutes] = (item.preferredTime || "09:00").split(":");
    const frequency = item.frequency || ROUTINE_FREQUENCY.WEEKLY;
    const preferredDay = item.preferredDay ?? 6;

    // Intra-day HOURLY cadence: overdue is capped to TODAY only (NOT the 30-day
    // lookback). A dose missed earlier today is actionable; one missed weeks ago
    // is not and would flood the list. Each unresolved past occurrence from today
    // shows once, resolving independently. The start still clamps to the
    // routine's creation / item start so a routine made today backfills nothing.
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(item, routine);
      const anchor = getHourlyAnchor(
        routine,
        item,
        parseInt(hours),
        parseInt(minutes),
        now,
      );
      const hourlyStart = clampOverdueStart(startOfDay(now), routine, item);
      hourlyOccurrences(anchor, intervalHours, hourlyStart, now, {
        includeEnd: false,
      }).forEach((occ) => {
        reminders.push({
          id: wellnessInstanceId(routine.id, checkType, itemIndex, occ, frequency),
          routineId: routine.id,
          wellnessCheckItemIndex: itemIndex,
          petId: routine.petId,
          type: "wellness_check",
          checkType,
          title: checkLabel,
          description: getWellnessCheckDescription(item),
          scheduledAt: occ.toISOString(),
          nextTriggerAt: occ.toISOString(),
          status: REMINDER_STATUS.OVERDUE,
          priority: "medium",
          timeSensitive: item.timeSensitive ?? false,
          notificationEnabled: item.reminderEnabled ?? true,
          relatedTracker: getWellnessCheckTracker(checkType),
          primaryAction: getWellnessCheckAction(checkType),
          notes: item.notes || "",
          completedAt: null,
          snoozedUntil: null,
        });
      });
      return;
    }

    // Month-multiple and ONCE cadences match by an anchored date set (same set as
    // the forward generator), so overdue and future instances share one schedule.
    const cadenceDates = buildCadenceDateSet(
      routine,
      item,
      frequency,
      now,
      now,
    );
    // weekday / weekend / custom cadences match by a weekday set (null otherwise).
    const activeDays = dayPatternActiveDays(item, frequency);
    // Multi-day weekly/biweekly: explicit days[] (Mon=0); null → legacy single
    // preferredDay path (byte-for-byte). Biweekly "on" weeks anchor on startDate.
    const multiDays = weeklyMultiDays(item, frequency);
    const biweeklyAnchor = multiDays ? getScheduleAnchor(routine, item, now) : null;

    const effectiveStart = clampOverdueStart(windowStart, routine, item, { sinceScheduleSaved: true });
    let currentDate = startOfDay(effectiveStart);

    while (currentDate < now) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7;
      let shouldSchedule = false;

      if (frequency === ROUTINE_FREQUENCY.DAILY) {
        shouldSchedule = true;
      } else if (
        frequency === ROUTINE_FREQUENCY.WEEKLY ||
        frequency === ROUTINE_FREQUENCY.BIWEEKLY
      ) {
        shouldSchedule = multiDays
          ? multiDays.includes(dayOfWeek) &&
            (frequency === ROUTINE_FREQUENCY.WEEKLY ||
              isBiweeklyOnWeek(currentDate, biweeklyAnchor))
          : dayOfWeek === preferredDay;
      } else if (activeDays) {
        shouldSchedule = activeDays.includes(dayOfWeek);
      } else if (cadenceDates) {
        shouldSchedule = cadenceDates.has(currentDate.getTime());
      }

      if (shouldSchedule) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime < now && scheduledTime >= effectiveStart) {
          reminders.push({
            id: wellnessInstanceId(
              routine.id,
              checkType,
              itemIndex,
              currentDate,
              frequency,
            ),
            routineId: routine.id,
            wellnessCheckItemIndex: itemIndex,
            petId: routine.petId,
            type: "wellness_check",
            checkType,
            title: checkLabel,
            description: getWellnessCheckDescription(item),
            scheduledAt: scheduledTime.toISOString(),
            nextTriggerAt: scheduledTime.toISOString(),
            status: REMINDER_STATUS.OVERDUE,
            priority: "medium",
            timeSensitive: item.timeSensitive ?? false,
            notificationEnabled: item.reminderEnabled ?? true,
            relatedTracker: getWellnessCheckTracker(checkType),
            primaryAction: getWellnessCheckAction(checkType),
            notes: item.notes || "",
            completedAt: null,
            snoozedUntil: null,
          });
        }

        if (multiDays) {
          currentDate.setDate(currentDate.getDate() + 1);
        } else {
          advanceByFrequency(currentDate, frequency);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  });

  return reminders;
}

function generateOverdueMedicalCare(routine, now, windowStart) {
  const items = Array.isArray(routine.medicalCareItems)
    ? routine.medicalCareItems
    : [];
  const reminders = [];

  items.forEach((item) => {
    if (item.active === false) return;
    if (item.reminderEnabled === false) return;

    const careType = item.type;
    const baseFields = {
      routineId: routine.id,
      medicalCareItemId: item.id,
      petId: routine.petId,
      type: "medical_care",
      careType,
      title: buildMedicalCareTitle(item),
      description: buildMedicalCareDescription(item),
      status: REMINDER_STATUS.OVERDUE,
      priority: getMedicalCarePriority(careType),
      timeSensitive: item.timeSensitive ?? true,
      notificationEnabled: item.reminderEnabled ?? true,
      relatedTracker: "medical_care",
      primaryAction: getMedicalCarePrimaryAction(careType),
      notes: item.notes || "",
      completedAt: null,
      snoozedUntil: null,
    };

    const frequency = item.frequency;

    // --- HOURLY (every N hours): overdue is capped to TODAY only (never the
    // lookback window) — a dose missed earlier today is actionable, one missed
    // weeks ago would flood the list. Same machinery as wellness hourly overdue. ---
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(item, routine);
      const [h, m] = medicalCareHourlyAnchorTime(item).split(":");
      const anchor = getHourlyAnchor(
        routine,
        item,
        parseInt(h),
        parseInt(m),
        now,
      );
      const hourlyStart = clampOverdueStart(startOfDay(now), routine, item);
      hourlyOccurrences(anchor, intervalHours, hourlyStart, now, {
        includeEnd: false,
      }).forEach((occ) => {
        reminders.push({
          ...baseFields,
          id: medicalCareHourlyInstanceId(routine.id, item.id, occ),
          scheduledAt: occ.toISOString(),
          nextTriggerAt: occ.toISOString(),
        });
      });
      return;
    }

    // --- Dose-course items: medication, supplement (one or more times per day) ---
    if (careType === "medication" || careType === "supplement") {
      const times = Array.isArray(item.times) ? item.times : [];
      const effectiveStart = clampOverdueStart(windowStart, routine, item, { sinceScheduleSaved: true });
      // Parity with the future generator: don't emit doses after the course ended. The end day is a calendar day and
      // its own doses are part of the course (the forward generator rings them), so compare by day: comparing the dose
      // time with the end day's midnight dropped a missed dose of the LAST day from Overdue.
      const itemEnd = item.endDate ? parseLocalDate(item.endDate) : null;
      const itemEndValid = itemEnd && !isNaN(itemEnd.getTime());

      // Emit every past, in-window, pre-course-end dose of one cadence day.
      const emitOverdueDoseDay = (dayDate) => {
        times.forEach((time, timeIdx) => {
          const [hours, minutes] = time.split(":");
          const scheduledTime = new Date(dayDate);
          scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

          if (
            scheduledTime < now &&
            scheduledTime >= effectiveStart &&
            (!itemEndValid || startOfDay(scheduledTime) <= itemEnd)
          ) {
            const dateStr = dayDate.toISOString().split("T")[0];
            reminders.push({
              ...baseFields,
              id: `reminder_${routine.id}_${item.id}_${dateStr}_${timeIdx}`,
              scheduledAt: scheduledTime.toISOString(),
              nextTriggerAt: scheduledTime.toISOString(),
            });
          }
        });
      };

      // Back-compat / DAILY — a missed dose every day in the window. BYTE-FOR-BYTE.
      if (!frequency || frequency === ROUTINE_FREQUENCY.DAILY) {
        let currentDate = startOfDay(effectiveStart);
        while (currentDate < now) {
          emitOverdueDoseDay(currentDate);
          currentDate.setDate(currentDate.getDate() + 1);
        }
        return;
      }

      // Recurring cadence — same anchored schedule as the forward path, enumerated
      // backward across the lookback window.
      const anchor = getScheduleAnchor(routine, item, now);
      medicalCareOccurrences(
        item,
        frequency,
        anchor,
        effectiveStart,
        now,
      ).forEach((day) => emitOverdueDoseDay(day));
      return;
    }

    if (isManualOtherItem(item)) {
      // Nothing from before the schedule was saved. An item without that stamp
      // shows only today's, so switching these on never lists a backlog.
      const savedAt = item.scheduleSavedAt
        ? new Date(item.scheduleSavedAt)
        : startOfDay(now);
      const clamped = clampOverdueStart(windowStart, routine, item);
      const floor = savedAt > clamped ? savedAt : clamped;
      manualOtherInstances(routine, item, floor, now).forEach(({ id, at }) => {
        if (at < now && at >= floor) {
          reminders.push({
            ...baseFields,
            id,
            scheduledAt: at.toISOString(),
            nextTriggerAt: at.toISOString(),
          });
        }
      });
      return;
    }

    // --- Date-based items: vaccine, preventives, other ---
    const nextDueStr = item.nextDue;
    if (!nextDueStr) return;

    const nextDue = new Date(nextDueStr);
    if (isNaN(nextDue.getTime())) return;

    const effectiveStart = clampOverdueStart(windowStart, routine, item);
    const cadence = datedItemCadence(item);

    // No cadence / ONCE — single past occurrence.
    if (!cadence || isOnceFrequency(cadence)) {
      const { id, triggerTime } = onceDatedInstance(routine, item, nextDueStr);

      if (triggerTime < now && triggerTime >= effectiveStart) {
        reminders.push({
          ...baseFields,
          id,
          scheduledAt: triggerTime.toISOString(),
          nextTriggerAt: triggerTime.toISOString(),
        });
      }
      return;
    }

    // Recurring cadence — same anchored schedule as the forward path, enumerated
    // backward across the lookback window.
    const anchor = parseLocalDate(nextDueStr) || nextDue;
    const offsetDays = dateBasedReminderOffsetDays(item);
    // A "remind N days before due" offset can put a still-future occurrence's
    // trigger in the past, so widen the search past `now` by that offset.
    const occEnd = new Date(now);
    occEnd.setDate(occEnd.getDate() + Math.max(0, -offsetDays));

    datedItemOccurrences(
      item,
      cadence,
      anchor,
      effectiveStart,
      occEnd,
    ).forEach((due) => {
      const nineOClock = new Date(due);
      nineOClock.setDate(nineOClock.getDate() + ringOffsetDays(routine, item, due));
      nineOClock.setHours(9, 0, 0, 0);
      const triggerTime = datedRingTime(item, nineOClock);

      if (triggerTime < now && triggerTime >= effectiveStart) {
        const dateStr = nineOClock.toISOString().split("T")[0];
        reminders.push({
          ...baseFields,
          id: `reminder_${routine.id}_${item.id}_${dateStr}`,
          scheduledAt: triggerTime.toISOString(),
          nextTriggerAt: triggerTime.toISOString(),
        });
      }
    });
  });

  return reminders;
}

function generateOverduePhotoChecks(routine, now, windowStart) {
  const reminders = [];

  const photoCheckSchedules =
    routine.photoCheckSchedule && Array.isArray(routine.photoCheckSchedule)
      ? routine.photoCheckSchedule
      : routine.bodyArea
        ? [
            {
              bodyArea: routine.bodyArea,
              frequency: routine.frequency || ROUTINE_FREQUENCY.WEEKLY,
              preferredDay: routine.preferredDay ?? 6,
              preferredTime: routine.times?.[0] || "10:00",
              reminderEnabled: routine.notificationEnabled ?? true,
              timeSensitive: routine.timeSensitive ?? false,
              notes: routine.notes || "",
            },
          ]
        : [];

  photoCheckSchedules.forEach((schedule, scheduleIndex) => {
    if (schedule.reminderEnabled === false) return;

    const preferredDay = schedule.preferredDay ?? 6;
    const [hours, minutes] = (schedule.preferredTime || "10:00").split(":");
    const frequency = schedule.frequency || ROUTINE_FREQUENCY.WEEKLY;

    // HOURLY: overdue capped to TODAY only (same as wellness / medical-care
    // hourly overdue), clamped to the routine/schedule start.
    if (isHourlyFrequency(frequency)) {
      const intervalHours = resolveIntervalHours(schedule, routine);
      const anchor = getHourlyAnchor(
        routine,
        schedule,
        parseInt(hours),
        parseInt(minutes),
        now,
      );
      const hourlyStart = clampOverdueStart(startOfDay(now), routine, schedule);
      hourlyOccurrences(anchor, intervalHours, hourlyStart, now, {
        includeEnd: false,
      }).forEach((occ) => {
        reminders.push({
          id: `reminder_${routine.id}_${schedule.bodyArea}_${
            startOfDay(occ).toISOString().split("T")[0]
          }_${hourlyIdSuffix(occ)}`,
          routineId: routine.id,
          photoCheckScheduleIndex: scheduleIndex,
          petId: routine.petId,
          type: "photo_check",
          title: photoCheckTitle(schedule.bodyArea),
          description: photoCheckDescription(schedule.bodyArea),
          scheduledAt: occ.toISOString(),
          nextTriggerAt: occ.toISOString(),
          status: REMINDER_STATUS.OVERDUE,
          priority: "medium",
          timeSensitive: schedule.timeSensitive ?? false,
          notificationEnabled: schedule.reminderEnabled ?? true,
          relatedTracker: "photo_check",
          relatedBodyArea: schedule.bodyArea,
          primaryAction: actionLabel("takePhoto"),
          notes: schedule.notes || "",
          completedAt: null,
          snoozedUntil: null,
        });
      });
      return;
    }

    // Same rule as the upcoming generator: daily ignores preferredDay.
    const isDaily = frequency === ROUTINE_FREQUENCY.DAILY;
    // Month-multiple and ONCE cadences match by an anchored date set (same set as
    // the forward generator), so overdue and future instances share one schedule.
    const cadenceDates = buildCadenceDateSet(
      routine,
      schedule,
      frequency,
      now,
      now,
    );
    // weekday / weekend / custom cadences match by a weekday set (null otherwise).
    const activeDays = dayPatternActiveDays(schedule, frequency);
    // Multi-day weekly/biweekly: explicit days[] (Mon=0); null → legacy single
    // preferredDay path (byte-for-byte). Biweekly "on" weeks anchor on startDate.
    const multiDays = weeklyMultiDays(schedule, frequency);
    const biweeklyAnchor = multiDays
      ? getScheduleAnchor(routine, schedule, now)
      : null;

    const effectiveStart = clampOverdueStart(windowStart, routine, schedule, { sinceScheduleSaved: true });
    let currentDate = startOfDay(effectiveStart);

    while (currentDate < now) {
      const dayOfWeek = (currentDate.getDay() + 6) % 7;
      const matchesDay = cadenceDates
        ? cadenceDates.has(currentDate.getTime())
        : activeDays
          ? activeDays.includes(dayOfWeek)
          : multiDays
            ? multiDays.includes(dayOfWeek) &&
              (frequency === ROUTINE_FREQUENCY.WEEKLY ||
                isBiweeklyOnWeek(currentDate, biweeklyAnchor))
            : isDaily || dayOfWeek === preferredDay;

      if (matchesDay) {
        const scheduledTime = new Date(currentDate);
        scheduledTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

        if (scheduledTime < now && scheduledTime >= effectiveStart) {
              reminders.push({
            id: `reminder_${routine.id}_${schedule.bodyArea}_${
              currentDate.toISOString().split("T")[0]
            }`,
            routineId: routine.id,
            photoCheckScheduleIndex: scheduleIndex,
            petId: routine.petId,
            type: "photo_check",
            title: photoCheckTitle(schedule.bodyArea),
            description: photoCheckDescription(schedule.bodyArea),
            scheduledAt: scheduledTime.toISOString(),
            nextTriggerAt: scheduledTime.toISOString(),
            status: REMINDER_STATUS.OVERDUE,
            priority: "medium",
            timeSensitive: schedule.timeSensitive ?? false,
            notificationEnabled: schedule.reminderEnabled ?? true,
            relatedTracker: "photo_check",
            relatedBodyArea: schedule.bodyArea,
            primaryAction: actionLabel("takePhoto"),
            notes: schedule.notes || "",
            completedAt: null,
            snoozedUntil: null,
          });
        }

        if (isDaily || cadenceDates || activeDays || multiDays) {
          currentDate.setDate(currentDate.getDate() + 1);
        } else if (frequency === ROUTINE_FREQUENCY.WEEKLY) {
          currentDate.setDate(currentDate.getDate() + 7);
        } else if (frequency === ROUTINE_FREQUENCY.BIWEEKLY) {
          currentDate.setDate(currentDate.getDate() + 14);
        } else {
          currentDate.setDate(currentDate.getDate() + 30);
        }
      } else {
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }
  });

  return reminders;
}
