import { useQuery } from "@tanstack/react-query";
import { routineCareItems, pastCareItems } from "@/utils/doseHistory";

// Routine meds in the medical record (see utils/doseHistory.js). Reads the same endpoints Today and Routines read;
// the dose history shares the "medical-care-logs" / "reminder-dismissals" key prefixes, so a dose, skip or note
// logged anywhere (and an edit / delete of a note) refreshes it.

export function routineMedsKey(petId) {
  return ["routines", petId, "record-meds"];
}

export function useRoutineMeds(petId) {
  return useQuery({
    queryKey: routineMedsKey(petId),
    // The meds in a routine now, then the past ones (a deleted routine, an item removed from one): those stay in the
    // clinical history with their first and last dose, read from the dose logs. A failed past read never hides the
    // current list.
    queryFn: async () => {
      const [res, pastRes] = await Promise.all([
        fetch(`/api/routines?petId=${petId}`),
        fetch(`/api/health/medical-care-logs?petId=${petId}&items=1`).catch(() => null),
      ]);
      if (!res.ok) throw new Error("Failed to fetch routines");
      const data = await res.json();
      const current = routineCareItems(data?.routines ?? data ?? [], { petId });
      let summary = [];
      if (pastRes?.ok) {
        try {
          summary = (await pastRes.json())?.items ?? [];
        } catch {
          summary = [];
        }
      }
      return [...current, ...pastCareItems(summary, current)];
    },
    enabled: !!petId,
    staleTime: 1000 * 30,
  });
}

export function useRoutineMedLogs(petId, item) {
  return useQuery({
    queryKey: ["medical-care-logs", petId, "item", item?.routineId, item?.itemId],
    queryFn: async () => {
      const qs = `petId=${petId}&routineId=${item.routineId}&itemId=${encodeURIComponent(item.itemId)}&limit=1000`;
      const res = await fetch(`/api/health/medical-care-logs?${qs}`);
      if (!res.ok) throw new Error("Failed to fetch dose history");
      const data = await res.json();
      return data?.logs ?? [];
    },
    enabled: !!petId && !!item,
  });
}

// Same key + shape as useTodayReminders' dismissals list, so the two share one cache entry.
export function usePetDismissals(petId, enabled = true) {
  return useQuery({
    queryKey: ["reminder-dismissals", petId],
    queryFn: async () => {
      const res = await fetch(`/api/health/reminder-dismissals?petId=${petId}`);
      if (!res.ok) throw new Error("Failed to fetch reminder-dismissals");
      const data = await res.json();
      return data?.dismissals ?? [];
    },
    enabled: !!petId && enabled,
    staleTime: 1000 * 60,
  });
}
