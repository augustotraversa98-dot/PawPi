import { getSessionEpoch } from "@/utils/auth/sessionEpoch";
import { create } from "zustand";
import { generateRemindersFromRoutine } from "@/utils/reminderGenerator";
import useRemindersStore from "./remindersStore";
import { queryClient } from "@/utils/queryClient";
import { reconcileRoutineNotifications } from "@/utils/notifications";
import { isPetLost } from "./petAccessStore";
import { liveSnoozedIds } from "@/utils/snoozedAlarms";
import { fetchResolvedIds, resolutionCandidates } from "@/utils/householdResolution";
import { routinesQueryKey, fetchRoutinesRaw } from "@/utils/routinesQuery";
import { normalizeRoutineShape } from "@/utils/routineShape";

// The medicine's name. Today's form saves `medicationName`; some stored rows (Aug 2026) hold it as `name`, and their
// reminders read "Medication" instead of "Apoquel". Read-only: the row is not rewritten.
export const medicationNameOf = (details) => details?.medicationName || details?.name || undefined;

// A database routine row in the shape the app (cards, generators) uses. List fields are coerced to lists
// (normalizeRoutineShape): a malformed stored row must not crash a screen or the reminders of other routines.
const toAppRoutine = (routine) => normalizeRoutineShape({
  id: routine.id.toString(),
  petId: routine.pet_id.toString(),
  type: routine.routine_type,
  isActive: routine.is_active,
  title: routine.title,
  description: routine.description,

  // Feeding-specific: feeding_schedule JSON array
  meals: routine.feeding_schedule || [],

  // Walk-specific: walk_schedule JSON array
  walks: routine.walk_schedule || [],

  // Medication-specific
  medicationName: medicationNameOf(routine.medication_details),
  dose: routine.medication_details?.dose,
  prescribedBy: routine.medication_details?.prescribedBy,
  instructions: routine.medication_details?.instructions,
  startDate: routine.medication_details?.startDate,
  endDate: routine.medication_details?.endDate,

  // Photo check specific - support both new multi-area and legacy single-area
  photoCheckSchedule:
    routine.photo_check_details?.photoCheckSchedule ||
    (routine.photo_check_details?.bodyArea
      ? [
          {
            bodyArea: routine.photo_check_details.bodyArea,
            frequency: routine.frequency,
            preferredDay: routine.preferred_day,
            preferredTime: routine.times?.[0] || "10:00",
            reminderEnabled: routine.notification_enabled,
            timeSensitive: routine.time_sensitive,
            notes: routine.notes || "",
          },
        ]
      : null),
  bodyArea: routine.photo_check_details?.bodyArea, // Legacy field

  // Medical Care specific - multi-item schedule
  medicalCareItems: routine.medical_care_details?.medicalCareItems || [],

  // Wellness Check specific - multi-item schedule (use camelCase to match RoutineCard expectations)
  wellnessCheckItems: routine.wellness_check_schedule || [],

  // General fields
  frequency: routine.frequency,
  preferredDay: routine.preferred_day,
  times: routine.times || [],
  days: routine.days || [],
  notificationEnabled: routine.notification_enabled,
  timeSensitive: routine.time_sensitive,
  notes: routine.notes,
  createdAt: routine.created_at,
  updatedAt: routine.updated_at,
  // Soft-delete marker. The backend already excludes deleted routines from
  // this fetch, so this is normally null; carried so the listing/generators
  // can defensively skip any soft-deleted routine that ever reaches state.
  deletedAt: routine.deleted_at ?? null,
});

// After the alarms are in step with the routines, take away those the household has already done (PR5b 1E). Runs after
// arming so a slow or failed log read can never delay or lose an alarm.
async function dropAlarmsAlreadyLogged(petId, generated, routines, epoch) {
  try {
    const { setResolved, snoozes } = useRemindersStore.getState();
    const instances = resolutionCandidates(generated, routines, snoozes);
    const { resolved, complete } = await fetchResolvedIds(petId, instances);
    if (epoch !== getSessionEpoch() || isPetLost(petId)) return;
    await setResolved(petId, resolved, { merge: !complete });
  } catch (error) {
    console.warn("[routinesStore] resolved-instances check failed:", error?.message);
  }
}

async function runRoutinesLoad(set, get, petId, { epoch, background, silent }) {
  const quiet = background || silent;
  // Is this still the dog whose routines the screens should show?
  const isShown = () => !background && latestShownPet === String(petId);
  try {
    if (!quiet) set({ loading: true, error: null });

    // Always a LIVE read (staleTime 0: callers rely on it after edits and on pull-to-refresh), but
    // through the shared ["routines", petId] entry so a request already in flight for this pet —
    // e.g. the Feed's "first reminder" checklist read at launch — is joined, not repeated, and
    // its result refreshes that checklist too. No retry: a failure surfaces as before.
    const data = await queryClient.fetchQuery({
      queryKey: routinesQueryKey(petId),
      queryFn: () => fetchRoutinesRaw(petId),
      staleTime: 0,
      retry: false,
    });
    const transformedRoutines = (data.routines || []).map(toAppRoutine);

    // The user this load was for may have logged out / switched while we awaited the network: drop it.
    if (epoch !== getSessionEpoch()) return [];
    // Same for the dog: access to it was lost while we were loading (utils/petAccess already cleared it).
    if (isPetLost(petId)) {
      if (!quiet) set({ loading: false });
      return [];
    }

    if (isShown()) {
      set({ routines: transformedRoutines, loading: false, error: null, initialized: true });
    }

    // Generate reminders from active routines. (AUDIT A-17) The store commits them in ONE
    // batch so loading N routines fires a single reminders-store commit, not N
    // (each of which re-rendered every subscriber, e.g. HealthToday).
    const activeRoutines = transformedRoutines.filter((r) => r.isActive);
    // One routine whose stored schedule the generator cannot read (malformed JSONB) must not stop the
    // reminders of every OTHER routine of the dog, nor turn the whole load into an error screen.
    const allReminders = activeRoutines.flatMap((routine) => {
      try {
        return generateRemindersFromRoutine(routine);
      } catch (genError) {
        console.warn("[routinesStore] skipped reminders of routine", routine.id, genError?.message);
        return [];
      }
    });
    await useRemindersStore.getState().syncPetReminders(petId, allReminders, transformedRoutines);

    // Cancel duplicate/orphan OS notifications left by earlier launches or other devices (F1-01).
    // Scoped to the pet that was loaded (plus the pets generated for), so it ALSO runs when the load generated nothing:
    // removing a dog's last active routine must not leave its alarms armed. An active snooze of a still-active routine
    // is a wanted alarm even though its (past) instance is not generated any more.
    if (epoch === getSessionEpoch()) {
      const petIds = new Set(
        allReminders.map((r) => r.petId).filter((x) => x != null).map(String),
      );
      if (petId != null) petIds.add(String(petId));
      const validReminderIds = new Set(allReminders.map((r) => r.id));
      for (const id of liveSnoozedIds(useRemindersStore.getState().snoozes, activeRoutines)) {
        validReminderIds.add(id);
      }
      try {
        let swept = 0;
        for (const id of petIds) {
          swept += (await reconcileRoutineNotifications({ petId: id, validReminderIds })) || 0;
        }
        // Orphans took room in the alarm budget: hand it to the next reminders.
        if (swept > 0) await useRemindersStore.getState().syncAlarms();
      } catch (sweepError) {
        // Housekeeping only — it must never turn a successful routines load into an error state.
        console.warn("[routinesStore] notification sweep failed:", sweepError?.message);
      }
      if (petId != null) {
        await dropAlarmsAlreadyLogged(petId, allReminders, activeRoutines, epoch);
      }
    }

    return transformedRoutines;
  } catch (error) {
    if (epoch !== getSessionEpoch()) return [];
    if (background) {
      console.warn("[routinesStore] background routines load failed:", error?.message);
      return null;
    }
    console.error("[routinesStore] Error loading routines:", error);
    if (!isShown()) return [];
    // An automatic refresh that fails must not blank the routines already shown for this dog.
    if (silent && get().routines.some((r) => String(r.petId) === String(petId))) {
      return get().routines;
    }
    // No mock fallback (AUDIT_2026-09 A-13): a failed load must surface as an error +
    // empty state, never as phantom sample routines generating phantom reminders.
    set({ error: error.message, loading: false, routines: [], initialized: true });
    return [];
  }
}

// One routines load at a time PER DOG: two overlapping loads would both see "this reminder is new" and store it twice.
// `coalesce` (the automatic triggers: pet select, app foreground, a newly shared dog) joins a load already on its way;
// everything else (after an edit, pull-to-refresh) queues a fresh read behind it, so it can never get a stale answer.
const loadQueues = new Map();

function enqueueLoad(key, run, coalesce) {
  const queued = loadQueues.get(key);
  if (coalesce && queued) return queued;
  const tail = queued ? queued.then(run, run) : run();
  loadQueues.set(key, tail);
  const done = () => {
    if (loadQueues.get(key) === tail) loadQueues.delete(key);
  };
  tail.then(done, done);
  return tail;
}

// The dog the person asked for last. A slower answer about a previously selected dog must not replace its routines.
let latestShownPet = null;

// Which list holds a routine type's inner items, and the updateRoutine() fields that persist it.
export const ROUTINE_ITEM_LISTS = {
  medical_care: {
    field: "medicalCareItems",
    updates: (items) => ({
      medicalCareItems: items,
      description: `${items.length} care item${items.length > 1 ? "s" : ""}`,
    }),
  },
  wellness_check: { field: "wellnessCheckItems", updates: (items) => ({ wellnessCheckSchedule: items }) },
  walk: { field: "walks", updates: (items) => ({ walks: items }) },
  feeding: { field: "meals", updates: (items) => ({ meals: items }) },
};

// Remove exactly one entry: by id when the stored entries carry ids; else (legacy rows without ids)
// by check type; else by position. Never removes more than one; no match → the same list back.
export function removeItemFromList(list, { itemId, index, checkType } = {}) {
  if (!Array.isArray(list)) return [];
  const sameId = (it) => it && it.id != null && itemId != null && String(it.id) === String(itemId);
  let at = list.findIndex(sameId);
  if (at === -1 && checkType != null) at = list.findIndex((it) => it && it.id == null && it.checkType === checkType);
  if (at === -1 && itemId == null && checkType == null && Number.isInteger(index) && index >= 0 && index < list.length) {
    at = index;
  }
  if (at === -1) return list;
  return list.filter((_, i) => i !== at);
}

const useRoutinesStore = create((set, get) => ({
  // State
  routines: [],
  initialized: false,
  loading: false,
  error: null,

  // Load a dog's routines from the database, keep its reminders in step with them and arm its alarms.
  //   background  the dog is NOT the one on screen (a newly shared dog, the other dogs on foreground): reminders and
  //               alarms only; `routines`, `loading` and `error` are left alone. Resolves null if the read failed.
  //   silent      an automatic refresh of the dog on screen: no spinner, and a failed read keeps what is shown.
  //   coalesce    join a load of this dog that is already on its way.
  loadRoutines: (petId, { background = false, silent = false, coalesce = false } = {}) => {
    // The signed-in identity this load is FOR, captured when it is ASKED for (it may be queued behind another one).
    const epoch = getSessionEpoch();
    if (!background) latestShownPet = String(petId);
    return enqueueLoad(
      String(petId),
      () => runRoutinesLoad(set, get, petId, { epoch, background, silent }),
      coalesce,
    );
  },

  // Initialize reminders (call once on app start)
  initializeReminders: () => {
    if (get().initialized) return;

    const activeRoutines = get().routines.filter((r) => r.isActive);
    const remindersStore = useRemindersStore.getState();

    activeRoutines.forEach((routine) => {
      const reminders = generateRemindersFromRoutine(routine);
      remindersStore.addRemindersFromRoutine(reminders);
    });

    set({ initialized: true });
  },

  // Actions
  addRoutine: async (routine) => {
    try {
      set({ loading: true, error: null });

      // Transform app format to database format
      const payload = {
        petId: routine.petId,
        type: routine.type,
        isActive: routine.isActive ?? true,
        title: routine.title,
        description: routine.description,

        // Feeding-specific: send meals as JSON
        feedingSchedule: routine.type === "feeding" ? routine.meals : null,

        // Walk-specific: send walks as JSON
        walkSchedule: routine.type === "walk" ? routine.walks : null,

        // Medication-specific
        medicationDetails:
          routine.type === "medication"
            ? {
                medicationName: routine.medicationName,
                dose: routine.dose,
                prescribedBy: routine.prescribedBy,
                instructions: routine.instructions,
                startDate: routine.startDate,
                endDate: routine.endDate,
              }
            : null,

        // Photo check specific - save multi-area schedule
        photoCheckDetails:
          routine.type === "photo_check"
            ? {
                photoCheckSchedule: routine.photoCheckSchedule,
                bodyArea: routine.bodyArea, // Legacy field for backward compatibility
              }
            : null,

        // Medical Care specific - save full multi-item array
        medicalCareDetails:
          routine.type === "medical_care"
            ? { medicalCareItems: routine.medicalCareItems || [] }
            : null,

        // Wellness Check specific - save wellness check schedule
        wellnessCheckSchedule:
          routine.type === "wellness_check"
            ? routine.wellnessCheckSchedule || []
            : null,

        // General fields
        frequency: routine.frequency,
        preferredDay: routine.preferredDay,
        times: routine.times,
        days: routine.days,
        notificationEnabled: routine.notificationEnabled ?? true,
        timeSensitive: routine.timeSensitive ?? true,
        notes: routine.notes,
      };

      const response = await fetch("/api/routines", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`Failed to create routine: ${response.statusText}`);
      }

      const data = await response.json();
      const newRoutine = data.routine;

      // Transform back to app format
      const transformedRoutine = normalizeRoutineShape({
        id: newRoutine.id.toString(),
        petId: newRoutine.pet_id.toString(),
        type: newRoutine.routine_type,
        isActive: newRoutine.is_active,
        title: newRoutine.title,
        description: newRoutine.description,
        meals: newRoutine.feeding_schedule || [],
        walks: newRoutine.walk_schedule || [],
        medicationName: medicationNameOf(newRoutine.medication_details),
        dose: newRoutine.medication_details?.dose,
        prescribedBy: newRoutine.medication_details?.prescribedBy,
        instructions: newRoutine.medication_details?.instructions,
        startDate: newRoutine.medication_details?.startDate,
        endDate: newRoutine.medication_details?.endDate,
        photoCheckSchedule:
          newRoutine.photo_check_details?.photoCheckSchedule ||
          (newRoutine.photo_check_details?.bodyArea
            ? [
                {
                  bodyArea: newRoutine.photo_check_details.bodyArea,
                  frequency: newRoutine.frequency,
                  preferredDay: newRoutine.preferred_day,
                  preferredTime: newRoutine.times?.[0] || "10:00",
                  reminderEnabled: newRoutine.notification_enabled,
                  timeSensitive: newRoutine.time_sensitive,
                  notes: newRoutine.notes || "",
                },
              ]
            : null),
        bodyArea: newRoutine.photo_check_details?.bodyArea,
        medicalCareItems: newRoutine.medical_care_details?.medicalCareItems || [],
        // Use `wellnessCheckItems` to match the reminder generator and loadRoutines
        // (the old `wellnessCheckSchedule` key meant new wellness routines generated
        // no reminders until reload).
        wellnessCheckItems: newRoutine.wellness_check_schedule || [],
        frequency: newRoutine.frequency,
        preferredDay: newRoutine.preferred_day,
        times: newRoutine.times || [],
        days: newRoutine.days || [],
        notificationEnabled: newRoutine.notification_enabled,
        timeSensitive: newRoutine.time_sensitive,
        notes: newRoutine.notes,
        createdAt: newRoutine.created_at,
        updatedAt: newRoutine.updated_at,
      });

      set((state) => ({
        routines: [...state.routines, transformedRoutine],
        loading: false,
      }));

      // Generate reminders from this routine
      useRemindersStore
        .getState()
        .addRemindersFromRoutine(generateRemindersFromRoutine(transformedRoutine));

      return transformedRoutine;
    } catch (error) {
      console.error("[routinesStore] Error creating routine:", error);
      set({ error: error.message, loading: false });
      throw error;
    }
  },

  updateRoutine: async (id, updates) => {
    try {
      set({ loading: true, error: null });

      const routine = get().routines.find((r) => r.id === id);
      if (!routine) {
        throw new Error("Routine not found");
      }

      // Transform app format to database format
      const payload = {
        id: parseInt(id),
        petId: updates.petId || routine.petId,
        type: updates.type || routine.type,
        isActive: updates.isActive ?? routine.isActive,
        title: updates.title || routine.title,
        description: updates.description || routine.description,

        // Feeding-specific: send meals as JSON
        feedingSchedule: updates.meals || routine.meals,

        // Walk-specific: send walks as JSON
        walkSchedule: updates.walks || routine.walks,

        // Medication-specific
        medicationDetails:
          updates.type === "medication" || routine.type === "medication"
            ? {
                medicationName:
                  updates.medicationName || routine.medicationName,
                dose: updates.dose || routine.dose,
                prescribedBy: updates.prescribedBy || routine.prescribedBy,
                instructions: updates.instructions || routine.instructions,
                startDate: updates.startDate || routine.startDate,
                endDate: updates.endDate || routine.endDate,
              }
            : null,

        // Photo check specific - save multi-area schedule
        photoCheckDetails:
          updates.type === "photo_check" || routine.type === "photo_check"
            ? {
                photoCheckSchedule:
                  updates.photoCheckSchedule || routine.photoCheckSchedule,
                bodyArea: updates.bodyArea || routine.bodyArea, // Legacy field
              }
            : null,

        // Medical Care specific - send the FULL items array so backend
        // replaces the stored list (no partial overwrites)
        medicalCareDetails:
          updates.type === "medical_care" || routine.type === "medical_care"
            ? {
                medicalCareItems:
                  updates.medicalCareItems !== undefined
                    ? updates.medicalCareItems
                    : routine.medicalCareItems || [],
              }
            : null,

        // Wellness Check specific - send the FULL items array
        wellnessCheckSchedule:
          updates.type === "wellness_check" || routine.type === "wellness_check"
            ? updates.wellnessCheckSchedule !== undefined
              ? updates.wellnessCheckSchedule
              // The in-store routine carries its items as `wellnessCheckItems` (see loadRoutines); the old
              // `wellness_check_schedule` fallback is a DB-row field that is never on the app object, so a
              // pause/resume PUT sent [] and wiped the routine (flow audit F1-04).
              : routine.wellnessCheckItems || []
            : null,

        // General fields
        frequency: updates.frequency || routine.frequency,
        preferredDay: updates.preferredDay ?? routine.preferredDay,
        times: updates.times || routine.times,
        days: updates.days || routine.days,
        notificationEnabled:
          updates.notificationEnabled ?? routine.notificationEnabled,
        timeSensitive: updates.timeSensitive ?? routine.timeSensitive,
        notes: updates.notes !== undefined ? updates.notes : routine.notes,
      };

      const response = await fetch("/api/routines", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`Failed to update routine: ${response.statusText}`);
      }

      const data = await response.json();
      const updatedRoutine = data.routine;

      // Transform back to app format
      const transformedRoutine = normalizeRoutineShape({
        id: updatedRoutine.id.toString(),
        petId: updatedRoutine.pet_id.toString(),
        type: updatedRoutine.routine_type,
        isActive: updatedRoutine.is_active,
        title: updatedRoutine.title,
        description: updatedRoutine.description,
        meals: updatedRoutine.feeding_schedule || [],
        walks: updatedRoutine.walk_schedule || [],
        medicationName: medicationNameOf(updatedRoutine.medication_details),
        dose: updatedRoutine.medication_details?.dose,
        prescribedBy: updatedRoutine.medication_details?.prescribedBy,
        instructions: updatedRoutine.medication_details?.instructions,
        startDate: updatedRoutine.medication_details?.startDate,
        endDate: updatedRoutine.medication_details?.endDate,
        photoCheckSchedule:
          updatedRoutine.photo_check_details?.photoCheckSchedule ||
          (updatedRoutine.photo_check_details?.bodyArea
            ? [
                {
                  bodyArea: updatedRoutine.photo_check_details.bodyArea,
                  frequency: updatedRoutine.frequency,
                  preferredDay: updatedRoutine.preferred_day,
                  preferredTime: updatedRoutine.times?.[0] || "10:00",
                  reminderEnabled: updatedRoutine.notification_enabled,
                  timeSensitive: updatedRoutine.time_sensitive,
                  notes: updatedRoutine.notes || "",
                },
              ]
            : null),
        bodyArea: updatedRoutine.photo_check_details?.bodyArea,
        medicalCareItems:
          updatedRoutine.medical_care_details?.medicalCareItems || [],
        wellnessCheckItems: updatedRoutine.wellness_check_schedule || [],
        frequency: updatedRoutine.frequency,
        preferredDay: updatedRoutine.preferred_day,
        times: updatedRoutine.times || [],
        days: updatedRoutine.days || [],
        notificationEnabled: updatedRoutine.notification_enabled,
        timeSensitive: updatedRoutine.time_sensitive,
        notes: updatedRoutine.notes,
        createdAt: updatedRoutine.created_at,
        updatedAt: updatedRoutine.updated_at,
      });

      set((state) => ({
        routines: state.routines.map((r) =>
          r.id === id ? transformedRoutine : r,
        ),
        loading: false,
      }));

      // Regenerate future reminders. AWAIT the removal first: it cancels the old
      // (no-lead) OS notifications and clears the upcoming instances in a set()
      // that lives past an `await cancelNotification` loop. Without the await,
      // addReminderFromRoutine's id-based dedup runs against the not-yet-removed
      // state, early-returns on every still-present instance, and the new
      // lead-time is never scheduled — the edit-Early-reminder repro.
      const remindersStore = useRemindersStore.getState();
      await remindersStore.removeFutureRemindersByRoutine(id);

      await remindersStore.addRemindersFromRoutine(
        generateRemindersFromRoutine(transformedRoutine),
      );

      // Editing rebuilds the occurrences fresh, so a previously-Closed heads-up
      // for an affected (still-future) occurrence must reappear. Photo/wellness
      // instance ids are stamped by DAY, so editing only the TIME keeps the same
      // id and the old `${id}::early` ack would keep suppressing the card while
      // the rescheduled push still fires. Clear those acks for this routine.
      // Awaited AFTER the regenerate (PR #52 ordering lesson); best-effort inside.
      // This also covers toggleRoutineActive re-enable, which routes through here.
      await get().clearEarlyDismissalsByRoutine(transformedRoutine.petId, id);

      return transformedRoutine;
    } catch (error) {
      console.error("[routinesStore] Error updating routine:", error);
      set({ error: error.message, loading: false });
      throw error;
    }
  },

  // Best-effort clear of a routine's heads-up acknowledgments (the `${id}::early`
  // rows) for one pet, so regenerated occurrences are not suppressed by stale
  // Closes. A failed clear must NOT block the save — log and move on.
  clearEarlyDismissalsByRoutine: async (petId, routineId) => {
    if (petId == null || routineId == null) return;
    try {
      const response = await fetch(
        `/api/health/reminder-dismissals?petId=${petId}&routineId=${routineId}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        console.warn(
          "[routinesStore] Failed to clear early dismissals:",
          response.status,
        );
      }
    } catch (error) {
      console.warn("[routinesStore] Error clearing early dismissals:", error);
    }
  },

  deleteRoutine: async (id) => {
    console.log("[routinesStore] deleteRoutine called", { id });
    try {
      set({ loading: true, error: null });

      // Capture the pet id BEFORE we drop the routine from state — reading it
      // afterward (off routines[0]) is fragile when the deleted routine is the
      // only/first one, and is what we refetch against below.
      const deletedRoutine = get().routines.find((r) => r.id === id);
      const petId = deletedRoutine?.petId ?? get().routines[0]?.petId ?? null;

      console.log("[routinesStore] Sending DELETE request to API");
      // Soft delete: the backend sets deleted_at + is_active = false. Past health
      // logs are untouched; the routine is excluded from every subsequent fetch.
      const response = await fetch(`/api/routines?id=${id}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(
          "[routinesStore] API delete failed:",
          response.status,
          errorText,
        );
        throw new Error(`Failed to delete routine: ${response.statusText}`);
      }

      console.log(
        "[routinesStore] API delete successful, removing from local state",
      );

      // Remove from local state
      set((state) => ({
        routines: state.routines.filter((routine) => routine.id !== id),
        loading: false,
      }));

      // Clear anything that could let this routine linger in Today/Upcoming.
      // AWAIT both before the refetch (the PR #52 ordering lesson): the removal
      // clears upcoming store instances inside a set() that lives past an
      // `await cancelNotification` loop, and clearing the `${id}::early` acks
      // hits the server — if the refetch ran first, a still-present instance or
      // a stale ack could race back into the lists.
      console.log("[routinesStore] Removing future reminders + early acks");
      const remindersStore = useRemindersStore.getState();
      await remindersStore.removeFutureRemindersByRoutine(id);
      // Reuse the store's own early-ack clear (added by ticket/early-reminder-headsup).
      // Note its arg order is (petId, routineId).
      await get().clearEarlyDismissalsByRoutine(petId, id);

      // Refetch routines to ensure UI is in sync with backend
      if (petId) {
        console.log("[routinesStore] Refetching routines for pet:", petId);
        await get().loadRoutines(petId);
      } else {
        console.log("[routinesStore] No pet ID found for refetch");
      }

      console.log("[routinesStore] deleteRoutine completed successfully");
    } catch (error) {
      console.error("[routinesStore] Error deleting routine:", error);
      set({ error: error.message, loading: false });
      throw error;
    }
  },

  // Remove ONE inner item (a care item, a check, a walk, a meal) from a SAVED routine and persist it
  // immediately (night run 2026-12-02, PR 3). Before this, Medical Care / Feeding only changed the
  // form's local state, so closing without the final Save brought the item back; Walks / Wellness sent
  // a raw partial PUT that left this store, the scheduled reminders and Health → Today stale (and
  // reset preferred_day on the server).
  //
  // The removal is applied to the STORED list (never the form's list), so unsaved edits to sibling
  // items are not silently saved. It goes through updateRoutine (full payload; regenerates the
  // routine's future reminders; past logs are never touched). Removing the LAST stored item deletes
  // the routine exactly like "Delete Routine" (soft delete + reminder/ack clear + refetch).
  // Returns "updated" | "deletedRoutine" | "notStored" (the item only exists in the open form).
  removeRoutineItem: async (id, { type, itemId, index, checkType } = {}) => {
    const routine = get().routines.find((r) => String(r.id) === String(id));
    if (!routine) throw new Error("Routine not found");
    const spec = ROUTINE_ITEM_LISTS[type || routine.type];
    if (!spec) throw new Error("This routine type has no inner items");

    const current = Array.isArray(routine[spec.field]) ? routine[spec.field] : [];
    const next = removeItemFromList(current, { itemId, index, checkType });
    if (next.length === current.length) return "notStored";

    if (next.length === 0) {
      await get().deleteRoutine(routine.id);
      return "deletedRoutine";
    }
    await get().updateRoutine(routine.id, spec.updates(next));
    return "updated";
  },

  toggleRoutineActive: async (id) => {
    const routine = get().routines.find((r) => r.id === id);
    if (!routine) return;

    const newIsActive = !routine.isActive;

    try {
      // Optimistically update UI
      set((state) => ({
        routines: state.routines.map((r) =>
          r.id === id ? { ...r, isActive: newIsActive } : r,
        ),
      }));

      // Update in database
      await get().updateRoutine(id, { isActive: newIsActive });

      const remindersStore = useRemindersStore.getState();

      if (newIsActive) {
        // Re-enable: regenerate reminders. Await the removal first for the same
        // ordering reason as updateRoutine — otherwise the dedup runs against
        // not-yet-removed instances and skips rescheduling (incl. lead-time).
        // (The `${id}::early` acks were already cleared by the awaited
        // updateRoutine call above, so the regenerated occurrences surface.)
        await remindersStore.removeFutureRemindersByRoutine(id);
        const updatedRoutine = { ...routine, isActive: true };
        await remindersStore.addRemindersFromRoutine(
          generateRemindersFromRoutine(updatedRoutine),
        );
      } else {
        // Disable: disable future reminders
        remindersStore.disableFutureRemindersByRoutine(id);
      }
    } catch (error) {
      // Revert on error
      set((state) => ({
        routines: state.routines.map((r) =>
          r.id === id ? { ...r, isActive: !newIsActive } : r,
        ),
      }));
      throw error;
    }
  },

  // Getters
  getActiveRoutines: () => {
    return get().routines.filter((r) => r.isActive);
  },

  getRoutinesByType: (type) => {
    return get().routines.filter((r) => r.type === type);
  },

  getRoutineById: (id) => {
    return get().routines.find((r) => r.id === id);
  },
}));

export default useRoutinesStore;
