import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentPet } from "./usePetProfile";
import { useVetAppointmentReminders } from "./useVetAppointmentReminders";
import useRoutinesStore from "@/store/routinesStore";
import useRemindersStore from "@/store/remindersStore";
import {
  buildResolutionIndex,
  buildOverdueReminders,
  instanceKey,
} from "@/utils/reminderResolution";
import {
  buildHeadsUpReminders,
  earlyDismissalKey,
} from "@/utils/headsUpReminders";
import { toDateStr } from "@/utils/wellnessLog";
import { usePendingMedicalLogs } from "@/utils/offlineOutbox";
import { withSnapshot } from "@/utils/offlineSnapshot";

// Lookback for past-due ("Overdue") enumeration. Instances older than this age out
// of Overdue silently. Configurable here; the resolver bounds the DB fetch to match.
export const OVERDUE_LOOKBACK_DAYS = 30;
const EMPTY_LOGS = [];

// Fetch a pet-scoped list from an API route, returning [] when no pet / on the
// guard. Mirrors the project's React Query convention (see useVetAppointmentReminders).
function usePetList(name, url, pick, petId) {
  return useQuery({
    // A name, or a full query key (the health log lists share the ["health", …] prefix their screens invalidate).
    queryKey: Array.isArray(name) ? name : [name, petId],
    queryFn: async () => {
      if (!petId) return [];
      // Offline: the last list read on this phone (utils/offlineSnapshot). Without the logs and skips, a cold start in
      // airplane mode would show every dose of the last 30 days as missed.
      const label = Array.isArray(name) ? name.slice(0, 2).join(".") : name;
      return withSnapshot(`today.${label}.${petId}`, async () => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch ${Array.isArray(name) ? name[1] : name}`);
        const data = await res.json();
        return pick(data) ?? [];
      });
    },
    enabled: !!petId,
    staleTime: 1000 * 60,
  });
}

/**
 * Today's reconciled Overdue list for the current pet.
 *
 * Derived DETERMINISTICALLY from the active pet's routines (past-due instances via
 * generateOverdueInstances) plus the DB-backed vet reminders, minus (resolved ∪
 * dismissed) — NOT from the mutable reminders store, so unrelated store activity can
 * never drop a missed item. A per-minute `now` tick drives recomputation so the list
 * tracks the clock rather than piggybacking on query refetches.
 *
 * Returns { overdue, headsUp, headsUpIds, dismiss, dismissEarly, dismissedKeys,
 * earlyDismissedKeys, isLoading, now, refreshNow }. `headsUp` is the active
 * early-reminder heads-up list (whole early window); `headsUpIds` is its id set so
 * the section layer keeps those instances out of Due Soon / Next Up.
 * `dismissEarly(reminder)` Closes a heads-up via the `${id}::early` key, leaving the
 * real instance untouched. `earlyDismissedKeys` is the set of those `${id}::early`
 * keys, surfaced so the section layer hides an early-dismissed instance from Due Soon
 * / Next Up while it is still future (it resumes its normal Overdue home once its
 * event time arrives — the `::early` key is partitioned out of `dismissedKeys` and
 * never reaches the Overdue selector).
 * `dismiss(reminder)` durably records a (real) skip; `dismissedKeys` is the current
 * skip set so the section layer can exclude dismissed instances uniformly. `now` (ms)
 * is the reactive clock — consumers section Snoozed / Due Soon / Next Up against
 * it so every section shares one time source.
 * `refreshNow()` advances the clock immediately (pull-to-refresh), so a refresh
 * reclassifies with the current time instead of waiting for the next tick.
 */
export function useTodayReminders({ now } = {}) {
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  const petId = currentPet?.id ?? null;
  const activePetId = petId != null ? String(petId) : null;

  const routines = useRoutinesStore((s) => s.routines);
  // Upcoming store instances — the source for heads-up (early) reminders. The store
  // is a flat multi-pet array, so we pet-scope it before deriving heads-up.
  const storeReminders = useRemindersStore((s) => s.reminders);
  // Active snoozes (instance id → snoozedUntil ISO). An actively snoozed
  // instance is excluded from Overdue — its home is the Snoozed section.
  const snoozes = useRemindersStore((s) => s.snoozes);
  const { data: vetReminders = [] } = useVetAppointmentReminders();

  // Per-minute clock tick so Overdue updates on the clock (a missed instance appears
  // within ~1 min and stays), instead of only when a query refetch / store change
  // happens to fire. Tests inject a fixed `now` to pin it.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (now != null) return; // caller pins the clock
    const id = setInterval(() => setTick(Date.now()), 60 * 1000);
    // Back from the background (e.g. the next morning): re-read the clock at once instead of
    // showing yesterday's sections until the next tick lands.
    const sub = AppState.addEventListener?.("change", (state) => {
      if (state === "active") setTick(Date.now());
    });
    return () => {
      clearInterval(id);
      sub?.remove?.();
    };
  }, [now]);
  const nowMs = now != null ? new Date(now).getTime() : tick;
  const refreshNow = useCallback(() => setTick(Date.now()), []);

  // (AUDIT A-30) Overdue is only ever resolved against RECENT logs, so bound the
  // four log fetches to the last 30 days (date-only, stable within a day → no key
  // churn) instead of downloading hundreds of all-time rows per pet switch. The
  // limits stay as a safety cap.
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const dismissalsQuery = usePetList(
    "reminder-dismissals",
    `/api/health/reminder-dismissals?petId=${petId}`,
    (d) => d.dismissals,
    petId,
  );
  const wellnessQuery = usePetList(
    "wellness-logs",
    `/api/health/wellness-logs?petId=${petId}&limit=200&since=${since30d}`,
    (d) => d.logs,
    petId,
  );
  const weightQuery = usePetList(
    "weight-logs",
    `/api/health/weight-logs?petId=${petId}&limit=50&since=${since30d}`,
    (d) => d.logs,
    petId,
  );
  const medicalQuery = usePetList(
    "medical-care-logs",
    `/api/health/medical-care-logs?petId=${petId}&limit=200&since=${since30d}`,
    (d) => d.logs,
    petId,
  );
  // Meals and walks for "Done today" (and the notes history under each): the newest of each, any family member's.
  // Keyed under ["health", "food-logs" | "walk-logs", …] so the screens that log a meal or walk refresh it too.
  const foodQuery = usePetList(
    ["health", "food-logs", petId, "today"],
    `/api/health/food-logs?petId=${petId}&limit=100`,
    (d) => d.logs,
    petId,
  );
  const walkQuery = usePetList(
    ["health", "walk-logs", petId, "today"],
    `/api/health/walk-logs?petId=${petId}&limit=100`,
    (d) => d.logs,
    petId,
  );
  const photoQuery = usePetList(
    "photo-checks",
    `/api/health/photo-checks?petId=${petId}&limit=100&since=${since30d}`,
    (d) => d.photoChecks,
    petId,
  );

  // Doses (and their notes) saved with no connection wait on the phone until they reach the server. Count them as
  // logged now, so a dose marked offline shows under "Done today" instead of coming back as overdue (TestFlight
  // build 43). The outbox drops each one once the server has it, and the refetch then brings the real row.
  const pendingMedical = usePendingMedicalLogs();
  const medicalLogs = useMemo(() => {
    const server = medicalQuery.data || EMPTY_LOGS;
    const mine = activePetId
      ? pendingMedical.filter((l) => String(l.pet_id) === activePetId)
      : EMPTY_LOGS;
    return mine.length === 0 ? server : [...server, ...mine];
  }, [medicalQuery.data, pendingMedical, activePetId]);

  const dismissalsKey = ["reminder-dismissals", petId];

  // Durable skips, exposed so the section layer can exclude dismissed instances
  // uniformly (Snoozed/Due Soon/Next Up apply the same "dismissed means gone"
  // rule the Overdue selector does). The same table also stores heads-up
  // acknowledgements under the `${id}::early` namespace — partition them out so
  // a heads-up Close can never read as a real dismissal of the instance.
  const dismissedKeys = useMemo(
    () =>
      new Set(
        (dismissalsQuery.data || [])
          .map((d) => d.instance_key)
          .filter((k) => k && !k.endsWith("::early")),
      ),
    [dismissalsQuery.data],
  );
  // Heads-up acknowledgements: the `${id}::early` keys, used to hide a heads-up
  // without touching the real instance's dismissal/surfacing.
  const earlyDismissedKeys = useMemo(
    () =>
      new Set(
        (dismissalsQuery.data || [])
          .map((d) => d.instance_key)
          .filter((k) => k && k.endsWith("::early")),
      ),
    [dismissalsQuery.data],
  );

  const overdue = useMemo(() => {
    if (!activePetId) return [];

    const index = buildResolutionIndex({
      wellnessLogs: wellnessQuery.data || [],
      weightLogs: weightQuery.data || [],
      medicalLogs,
      photoChecks: photoQuery.data || [],
    });

    return buildOverdueReminders({
      routines,
      vetReminders,
      index,
      dismissedKeys,
      now: new Date(nowMs),
      lookbackDays: OVERDUE_LOOKBACK_DAYS,
      petId,
      snoozes,
    });
  }, [
    activePetId,
    petId,
    nowMs,
    routines,
    vetReminders,
    snoozes,
    wellnessQuery.data,
    weightQuery.data,
    medicalLogs,
    photoQuery.data,
    dismissedKeys,
  ]);

  // Active heads-up (early) reminders for the WHOLE early window — independent of
  // the 6h Next Up horizon. Derived from the upcoming store instances (pet-scoped)
  // + the lead-time read back off each source routine. While an instance is a
  // heads-up it is NOT also surfaced in Due Soon / Next Up (the section layer
  // excludes `headsUpIds`); once now >= eventTime it leaves heads-up and resumes
  // normal sectioning.
  const headsUp = useMemo(() => {
    if (!activePetId) return [];
    return buildHeadsUpReminders({
      reminders: (storeReminders || []).filter(
        (r) => String(r?.petId) === activePetId,
      ),
      routines,
      vetReminders,
      now: new Date(nowMs),
      earlyDismissedKeys,
      dismissedKeys,
      snoozes,
    });
  }, [
    activePetId,
    storeReminders,
    routines,
    vetReminders,
    nowMs,
    earlyDismissedKeys,
    dismissedKeys,
    snoozes,
  ]);

  const headsUpIds = useMemo(
    () => new Set(headsUp.map((r) => r.id)),
    [headsUp],
  );

  // Record a dismissal under `key`, optimistically hiding it and rolling back on
  // failure. Shared by `dismiss` (real skip) and `dismissEarly` (heads-up Close);
  // the only difference is the namespace of the key passed in.
  const recordDismissal = async (key, reminder) => {
    queryClient.setQueryData(dismissalsKey, (old = []) =>
      old.some((d) => d.instance_key === key)
        ? old
        : [...old, { instance_key: key }],
    );

    try {
      const res = await fetch("/api/health/reminder-dismissals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petId,
          routineId: reminder.routineId ?? null,
          reminderType: reminder.type,
          instanceKey: key,
          scheduledDate: toDateStr(reminder.scheduledAt ?? reminder.nextTriggerAt),
        }),
      });
      if (!res.ok) throw new Error(`Dismiss failed: ${res.statusText}`);
    } catch (err) {
      // Roll back the optimistic hide on failure.
      queryClient.setQueryData(dismissalsKey, (old = []) =>
        old.filter((d) => d.instance_key !== key),
      );
      throw err;
    } finally {
      queryClient.invalidateQueries({ queryKey: dismissalsKey });
    }
  };

  const dismiss = async (reminder) => {
    const key = instanceKey(reminder);
    if (!petId || !key) return;
    return recordDismissal(key, reminder);
  };

  // Close/acknowledge a heads-up: durably hide ONLY the heads-up via the
  // `${id}::early` key. It must NOT resolve/complete/real-dismiss the reminder —
  // the real instance still surfaces normally at its true event time.
  const dismissEarly = async (reminder) => {
    const key = earlyDismissalKey(reminder);
    if (!petId || !key) return;
    return recordDismissal(key, reminder);
  };

  const isLoading =
    dismissalsQuery.isLoading ||
    wellnessQuery.isLoading ||
    weightQuery.isLoading ||
    medicalQuery.isLoading ||
    foodQuery.isLoading ||
    walkQuery.isLoading ||
    photoQuery.isLoading;

  return {
    overdue,
    headsUp,
    headsUpIds,
    dismiss,
    dismissEarly,
    dismissedKeys,
    earlyDismissedKeys,
    isLoading,
    now: nowMs,
    refreshNow,
    // The dog's recent medical-care logs (last 30 days): Today lists the doses logged today ("Done today").
    medicalLogs,
    // The dog's newest meals and walks: Today lists today's in "Done today", each with "Agregar nota".
    foodLogs: foodQuery.data || EMPTY_LOGS,
    walkLogs: walkQuery.data || EMPTY_LOGS,
  };
}
