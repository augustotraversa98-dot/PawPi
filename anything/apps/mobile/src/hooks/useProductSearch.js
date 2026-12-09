import { useQuery } from "@tanstack/react-query";
import { Platform } from "react-native";

// "Dog food in stock near me" — GET /api/shop/products/search → { items: [...] }: products a PawPi shop has in stock
// right now, each with its shop ({ id, slug, name, address, distance_km }). Empty → [] (no fake data).
//
// Params: { kind, species, brand, terms, lat, lng, radius, area }. `area` is only a searched area LABEL for the
// anonymous demand statistics, never an address or coordinates. Disabled until there is something to search for.
export function useProductSearch({ kind, species, brand, terms, lat, lng, radius, area, enabled = true } = {}) {
  const hasAsk = Boolean(kind || species || brand || (terms && terms.trim()));
  return useQuery({
    enabled: enabled && hasAsk,
    queryKey: ["product-search", { kind, species, brand, terms, lat, lng, radius, area }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (kind) params.set("kind", kind);
      if (species) params.set("species", species);
      if (brand) params.set("brand", brand);
      if (terms && terms.trim()) params.set("q", terms.trim());
      if (lat != null && lng != null) {
        params.set("lat", String(lat));
        params.set("lng", String(lng));
        if (radius != null) params.set("radius", String(radius));
      }
      if (area) params.set("area", area);
      params.set("platform", Platform.OS);
      const res = await fetch(`/api/shop/products/search?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to search products");
      const data = await res.json();
      return data.items ?? [];
    },
  });
}
