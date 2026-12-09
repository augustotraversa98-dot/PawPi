import { useQuery } from "@tanstack/react-query";
import { routineCareItems } from "@/utils/doseHistory";

// Routine meds in the medical record (see utils/doseHistory.js). Reads the same endpoints Today and Routines read;
// the dose history shares the "medical-care-logs" / "reminder-dismissals" key prefixes, so a dose, skip or note
// logged anywhere (and an edit / delete of a note) refreshes it.

export function routineMedsKey(petId) {
  return ["routines", petId, "record-meds"];
}

export function useRoutineMeds(petId) {
  return useQuery({
    queryKey: routineMedsKey(petId),
    queryFn: async () => {
      const res = await fetch(`/api/routines?petId=${petId}`);
      if (!res.ok) throw new Error("Failed to fetch routines");
      const data = await res.json();
      return routineCareItems(data?.routines ?? data ?? [], { petId });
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
