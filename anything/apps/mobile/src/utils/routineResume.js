import { ROUTINE_TYPES } from "@/data/routinesData";

// Resuming a paused routine (inactive → active). Past occurrences are re-derived from the schedule, so the days the
// routine was paused came back as missed in "Vencidos" (up to the 30-day Overdue window). Each item whose Overdue
// listing starts from its `scheduleSavedAt` (see reminderGenerator's clampOverdueStart) is stamped with the resume
// moment, so nothing from before the resume day is listed. Returns the updateRoutine() fields to send with the
// resume, or {} when there is nothing to stamp.
//
// Only items whose stamp is read as an Overdue floor and nothing else are stamped: wellness checks, medication /
// supplement doses, photo checks, and "Other" items that already carry a stamp. A vaccine's stamp also moves when its
// reminder rings, and an unstamped daily "Other" item stays silent until saved in its form, so those are left as they
// are. A legacy object-shaped wellness schedule is not rewritten.
const isDoseCourse = (item) => item?.type === "medication" || item?.type === "supplement";
const isStampedManualOther = (item) => item?.type === "other" && !item.nextDue && !!item.scheduleSavedAt;

const stampAll = (list, at, shouldStamp = () => true) => {
  let changed = false;
  const next = list.map((item) => {
    if (!item || typeof item !== "object" || !shouldStamp(item)) return item;
    changed = true;
    return { ...item, scheduleSavedAt: at };
  });
  return changed ? next : null;
};

export function resumeScheduleStamps(routine, now = new Date()) {
  const at = now.toISOString();
  if (routine?.type === ROUTINE_TYPES.WELLNESS_CHECK && Array.isArray(routine.wellnessCheckItems)) {
    const next = stampAll(routine.wellnessCheckItems, at);
    return next ? { wellnessCheckSchedule: next } : {};
  }
  if (routine?.type === ROUTINE_TYPES.MEDICAL_CARE && Array.isArray(routine.medicalCareItems)) {
    const next = stampAll(routine.medicalCareItems, at, (item) => isDoseCourse(item) || isStampedManualOther(item));
    return next ? { medicalCareItems: next } : {};
  }
  if (routine?.type === ROUTINE_TYPES.PHOTO_CHECK && Array.isArray(routine.photoCheckSchedule)) {
    const next = stampAll(routine.photoCheckSchedule, at);
    return next ? { photoCheckSchedule: next } : {};
  }
  return {};
}
