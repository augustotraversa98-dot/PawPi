import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

// Community events / meetups (ticket 2.74). Public read of upcoming published events; host-scoped
// create/edit/cancel; own-only RSVP toggle. Mirrors the forum hooks shape.

// ~1 km grid. The query key used the raw GPS fix, which moves a little on every location re-check
// (each time the app comes back to the front), so the screen kept starting a new load and showing the
// spinner over and over (iOS build 50).
export function roundCoord(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

// numeric columns can arrive as strings ("-34.45"); the map and "Directions" need real numbers.
export function normalizeEvent(e) {
  if (!e || typeof e !== "object") return e;
  const num = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  return { ...e, lat: num(e.lat), lng: num(e.lng) };
}

export function useEvents({ lat, lng } = {}) {
  const rLat = roundCoord(lat);
  const rLng = roundCoord(lng);
  return useQuery({
    queryKey: ["events", rLat, rLng],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (rLat != null && rLng != null) {
        qs.set("lat", String(rLat));
        qs.set("lng", String(rLng));
      }
      const res = await fetch(`/api/events${qs.toString() ? `?${qs}` : ""}`);
      if (!res.ok) throw new Error("Failed to load events");
      const data = await res.json();
      return Array.isArray(data.events) ? data.events.map(normalizeEvent) : [];
    },
    // A new position keeps the list on screen while it refreshes instead of a blank spinner.
    placeholderData: keepPreviousData,
  });
}

// One juntada with its organizer (+ pet) and who is going: { event, attendees }.
export function useEvent(id) {
  return useQuery({
    queryKey: ["events", "detail", id == null ? null : String(id)],
    enabled: id != null && id !== "",
    queryFn: async () => {
      const res = await fetch(`/api/events/${encodeURIComponent(id)}`);
      if (res.status === 404) return { event: null, attendees: [] };
      if (!res.ok) throw new Error("Failed to load event");
      const data = await res.json();
      return {
        event: normalizeEvent(data.event ?? null),
        attendees: Array.isArray(data.attendees) ? data.attendees : [],
      };
    },
  });
}

export function useUpdateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, ...body }) => {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update event");
      }
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["events"] }),
  });
}

export function useCreateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body) => {
      const res = await fetch(`/api/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.error || "Failed to create event");
      }
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["events"] }),
  });
}

export function useRsvpEvent() {
  const qc = useQueryClient();
  return useMutation({
    // mutateAsync({ eventId, status, pet_id?, calendar_event_id? }) → { rsvp, attendee_count }
    // calendar_event_id persists the per-attendee device calendar event id (2.80); pass
    // null to clear it (e.g. on un-RSVP).
    mutationFn: async ({ eventId, status, pet_id, calendar_event_id }) => {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/rsvp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, pet_id, calendar_event_id }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.error || "Failed to RSVP");
      }
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["events"] }),
  });
}

export function useCancelEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (eventId) => {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to cancel event");
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["events"] }),
  });
}
