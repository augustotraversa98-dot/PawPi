import { useQuery } from "@tanstack/react-query";
import { Platform } from "react-native";

// "Free on…" Services search — GET /api/services/available → { items: [...] }: only PawPi providers
// with at least one OPEN appointment slot on the chosen day(s), each with next_slots (UTC ISO) and the
// provider's time_zone. Same item shape as useServicesDiscover's provider rows, so the list and map
// render them unchanged.
//
// Params: { date, to, part, categories (array of category keys), lat, lng, radius, area }. `area` is
// only the searched area LABEL (e.g. "Palermo"), sent for the anonymous demand statistics; never an
// address or coordinates. `enabled` defaults to true when a date is set.
export function useAvailableProviders({
  date,
  to,
  part,
  categories,
  lat,
  lng,
  radius,
  area,
  enabled = true,
} = {}) {
  const cats = Array.isArray(categories) ? [...categories].sort() : [];
  return useQuery({
    enabled: enabled && Boolean(date),
    queryKey: ["services-available", { date, to, part, cats, lat, lng, radius, area }],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("date", date);
      if (to && to !== date) params.set("to", to);
      if (part && part !== "any") params.set("part", part);
      if (cats.length > 0) params.set("category", cats.join(","));
      if (lat != null && lng != null) {
        params.set("lat", String(lat));
        params.set("lng", String(lng));
        if (radius != null) params.set("radius", String(radius));
      }
      if (area) params.set("area", area);
      params.set("platform", Platform.OS);
      const res = await fetch(`/api/services/available?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to search availability");
      const data = await res.json();
      return data.items ?? [];
    },
  });
}
