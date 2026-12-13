import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toCanonicalDate, toCanonicalTime } from "@/utils/canonicalDateTime";
import { MY_PROVIDERS_QUERY_KEY, fetchMyProviders } from "@/utils/launchQueries";
import { useFocusedQuery } from "@/hooks/useFocusedPolling";

// Owner-facing provider discovery + booking (docs/provider-design.md §4 items 5–6).
// These wrap the public/owner routes shipped in T5/T6:
//   GET  /api/providers/discover?type=        — published providers (public fields)
//   GET  /api/providers/public/[slug]         — one provider + locations + active services
//   POST /api/providers/[id]/book             — owner books the active pet
// Pattern mirrors usePetProfile / useVetAppointmentReminders: relative
// fetch("/api/..."), a query key, throw on !res.ok.

// Browse PUBLISHED providers. Back-compat: pass a capability STRING
// (useDiscoverProviders("vet")) exactly as before. Services Hub P1
// (docs/SERVICES_HUB_PLAN.md) also accepts an OPTIONS object so later phases can
// drive the unified discovery surface:
//   useDiscoverProviders({ capability, lat, lng, radius, q, openNow })
// Each returned provider now also carries capabilities[], the primary location
// (lat/lng/location_name/hours_json), and — when lat+lng are supplied — distance_km,
// nearest-first. No screen consumes the new fields yet; this only widens the contract.
export function useDiscoverProviders(arg = "vet") {
  const opts = typeof arg === "string" ? { capability: arg } : arg || {};
  const { capability, provider_type, lat, lng, radius, q, openNow, limit, offset } = opts;

  return useQuery({
    // Every param is part of the key so distinct filters cache independently.
    queryKey: [
      "providers",
      "discover",
      { capability, provider_type, lat, lng, radius, q, openNow, limit, offset },
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (capability) params.set("capability", capability);
      if (provider_type) params.set("provider_type", provider_type);
      if (lat != null && lng != null) {
        params.set("lat", String(lat));
        params.set("lng", String(lng));
        if (radius != null) params.set("radius", String(radius));
      }
      if (q) params.set("q", q);
      if (openNow) params.set("openNow", "true");
      // Paging (AUDIT_2026-09 A-14): the route caps a page at 500 (default 200) and returns
      // `page.hasMore`; callers that need the long tail pass limit/offset explicitly.
      if (limit != null) params.set("limit", String(limit));
      if (offset != null) params.set("offset", String(offset));
      const qs = params.toString();
      const response = await fetch(
        `/api/providers/discover${qs ? `?${qs}` : ""}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch providers");
      }
      const data = await response.json();
      return data.providers ?? [];
    },
  });
}

// The owner's bookings ACROSS ALL SERVICES (GET /api/me/bookings) for the owner hub (ticket
// 2.14). Owner-scoped server-side (owner_user_id = me); returns { upcoming, past }, each row
// carrying provider/pet/service names so the hub can link into the per-feature screens. Empty
// → { upcoming: [], past: [] }.
export function useMyBookings() {
  return useQuery({
    queryKey: ["my-bookings", "owner"],
    // Booking status is changed by the PROVIDER (confirm / decline / complete, on their device) and by the owner's
    // Health → vet appointment edits, none of which can invalidate this cache: read it again on every opening.
    refetchOnMount: "always",
    queryFn: async () => {
      // The upcoming/past split happens server-side against this DATE, so it must be the
      // device's own local calendar day (see route.js) — not left for the server to guess.
      const today = toCanonicalDate(new Date());
      const response = await fetch(
        `/api/me/bookings?today=${encodeURIComponent(today)}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch bookings");
      }
      const data = await response.json();
      return { upcoming: data.upcoming ?? [], past: data.past ?? [] };
    },
  });
}

// The owner cancels one of their provider bookings (requested / confirmed). The server closes the booking workflow,
// frees the slot, stops reminders and tells the business (vet-appointments PUT, flow audit F3-08).
export function useCancelBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ bookingId }) => {
      const res = await fetch(`/api/vet-appointments`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: bookingId, status: "cancelled" }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.error || "Failed to cancel the booking");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["vet-appointments"] });
    },
  });
}

// The owner moves their own business booking to another open time (POST /api/me/bookings/[id]/reschedule),
// when the business lets clients reschedule that service. Body: { start_at } for a slot, else
// { appointment_date, appointment_time }. The error carries the server's message/code.
export function useRescheduleBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ bookingId, ...when }) => {
      const res = await fetch(`/api/me/bookings/${encodeURIComponent(bookingId)}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(when),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const error = new Error(body.error || "Failed to change the booking time");
        error.code = body.code ?? body.error;
        throw error;
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["vet-appointments"] });
      queryClient.invalidateQueries({ queryKey: ["providers", "availability"] });
    },
  });
}

// One booking's owner-scoped detail (GET /api/me/bookings/[id]) for the read-only booking
// summary screen: service/notes/status/date/time/provider/pet + the SETTLED payment
// (data.booking.paid = { amount_cents, currency } | null). Owner-scoped server-side; another
// owner's id 404s → query error. Disabled until an id is known.
export function useBookingDetail(id) {
  return useQuery({
    queryKey: ["my-bookings", "detail", id],
    enabled: id != null,
    refetchOnMount: "always", // same reason as useMyBookings: the provider changes the status remotely

    queryFn: async () => {
      const response = await fetch(`/api/me/bookings/${encodeURIComponent(id)}`);
      if (!response.ok) {
        throw new Error("Failed to fetch booking");
      }
      const data = await response.json();
      return data.booking;
    },
  });
}

// One published provider's PUBLIC profile: { provider, locations, services }.
// Disabled until a slug is known; a draft/unknown slug 404s → query error.
// The business page read, shared by the hook and by prefetchProviderProfile (a list starts it as the
// person taps, so the page is often ready by the time it slides in). The server now sends the first
// page of reviews with it; seeding that into the reviews query saves a second request that could only
// start once the provider id was known (it ran after this one, one more trip to the server).
export const providerProfileQueryKey = (slug) => ["providers", "public", slug];

async function fetchProviderProfile(queryClient, slug) {
  const response = await fetch(`/api/providers/public/${encodeURIComponent(slug)}`);
  if (!response.ok) {
    throw new Error("Failed to fetch provider");
  }
  const data = await response.json(); // { provider, locations, services, ..., reviews }
  const id = data?.provider?.id;
  if (queryClient && id != null && Array.isArray(data?.reviews)) {
    queryClient.setQueryData(["providers", "reviews", id], data.reviews);
  }
  return data;
}

export function useProviderProfile(slug) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: providerProfileQueryKey(slug),
    enabled: !!slug,
    queryFn: () => fetchProviderProfile(queryClient, slug),
  });
}

// Start loading a business page before it opens (fresh data within staleTime is reused, so a second
// tap costs nothing). Never throws: the page itself shows any error.
export function prefetchProviderProfile(queryClient, slug) {
  if (!queryClient || !slug) return;
  queryClient
    .prefetchQuery({
      queryKey: providerProfileQueryKey(String(slug)),
      queryFn: () => fetchProviderProfile(queryClient, String(slug)),
    })
    .catch(() => {});
}

// List a provider's reviews (ticket 2.2). Any authed user; returns the reviewer
// display name + pet + rating + body + date for a PUBLISHED provider. Keyed by
// provider id; disabled until an id is known.
export function useProviderReviews(providerId) {
  return useQuery({
    queryKey: ["providers", "reviews", providerId],
    enabled: providerId != null,
    queryFn: async () => {
      const response = await fetch(`/api/providers/${providerId}/reviews`);
      if (!response.ok) {
        throw new Error("Failed to fetch reviews");
      }
      const data = await response.json();
      return data.reviews ?? [];
    },
  });
}

// Write a review for a provider after a COMPLETED appointment (ticket 2.2). The
// backend gates on the caller having a completed booking with this provider and
// dedups one-per-booking, so the surface only OFFERS this after completion. On
// success we invalidate the provider's reviews + the discovery/profile aggregates
// so the new rating shows immediately.
export function useWriteReview() {
  const queryClient = useQueryClient();

  return useMutation({
    // mutateAsync({ providerId, rating, body?, pet_id?, appointment_id? })
    mutationFn: async ({ providerId, ...body }) => {
      const response = await fetch(`/api/providers/${providerId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to submit review");
      }
      return response.json(); // { review }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["providers", "reviews", variables?.providerId],
      });
      queryClient.invalidateQueries({ queryKey: ["providers", "my-visit-review", variables?.providerId] });
      // Aggregate rating shows on discovery cards + the provider profile.
      queryClient.invalidateQueries({ queryKey: ["providers", "discover"] });
      queryClient.invalidateQueries({ queryKey: ["providers", "public"] });
    },
  });
}

// The caller's own review of ONE visit (or null): a visit is reviewed once, then shows that review and offers to update it.
export const myVisitReviewKey = (providerId, appointmentId) => ["providers", "my-visit-review", providerId, appointmentId];
export function useMyVisitReview(providerId, appointmentId, { enabled = true } = {}) {
  return useQuery({
    queryKey: myVisitReviewKey(providerId, appointmentId),
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${providerId}/reviews?appointmentId=${encodeURIComponent(appointmentId)}`,
      );
      if (!response.ok) throw new Error("Failed to load your review");
      const data = await response.json();
      return data?.review ?? null;
    },
    enabled: enabled && providerId != null && appointmentId != null,
  });
}

// The author updates their own review (stars and words).
export function useUpdateReview() {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ providerId, reviewId, rating, body? })
    mutationFn: async ({ providerId, reviewId, rating, body }) => {
      const response = await fetch(`/api/providers/${providerId}/reviews`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ review_id: reviewId, rating, body: body ?? null }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update review");
      }
      return response.json(); // { review }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["providers", "reviews", variables?.providerId] });
      queryClient.invalidateQueries({ queryKey: ["providers", "my-visit-review", variables?.providerId] });
      queryClient.invalidateQueries({ queryKey: ["providers", "discover"] });
      queryClient.invalidateQueries({ queryKey: ["providers", "public"] });
    },
  });
}

// Book an appointment with a provider for the active pet. The booking lands as a
// vet_appointments row (source='owner', booking_status='requested'), so on success
// we invalidate the two pet-scoped keys the appointment surfaces flow through
// (useVetAppointmentReminders + the Vet Record list) so it appears immediately.
export function useBookProvider() {
  const queryClient = useQueryClient();

  return useMutation({
    // mutateAsync({ providerId, petId, capability?, service_id?,
    //   provider_location_id?, staff_user_id?, appointment_date, appointment_time,
    //   start_at?, end_at?, recurrence_rule?, order_id?, reason_for_visit?, notes?,
    //   title? }) — capability defaults to 'vet' server-side (ticket 2.4).
    mutationFn: async ({ providerId, ...body }) => {
      const response = await fetch(`/api/providers/${providerId}/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        // Surface the backend's 400/403/404 message rather than swallowing it.
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to book appointment");
      }
      return response.json(); // { appointment }
    },
    onSuccess: (_data, variables) => {
      const petId = variables?.petId;
      queryClient.invalidateQueries({ queryKey: ["vet-appointments", petId] });
      queryClient.invalidateQueries({
        queryKey: ["vet-appointment-reminders", petId],
      });
      // The owner hub's My Activity reads useMyBookings (["my-bookings","owner"]); invalidate it
      // so a just-made booking (free OR paid — both create the row through this mutation) appears
      // immediately without a manual pull-to-refresh.
      queryClient.invalidateQueries({ queryKey: ["my-bookings", "owner"] });
    },
  });
}

// A provider's OPEN bookable slots over a date range (GET /api/providers/[id]/availability,
// PR-1). Returns { time_zone, availability:[{date, slots:[{start,end}]}] } — slots are
// ABSOLUTE-UTC instants the picker formats in time_zone. Disabled until providerId + from +
// to are known; every param is in the key so each month/capability/staff caches separately
// (the OSDE-style picker refetches per visible month).
export function useProviderAvailability(
  providerId,
  { from, to, capability, staffUserId, serviceId } = {},
) {
  return useQuery({
    queryKey: [
      "providers",
      "availability",
      providerId,
      { from, to, capability, staffUserId, serviceId },
    ],
    enabled: providerId != null && !!from && !!to,
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("from", from);
      params.set("to", to);
      if (capability) params.set("capability", capability);
      if (staffUserId != null) params.set("staff_user_id", String(staffUserId));
      // Slots render at the chosen SERVICE's duration when one is selected (COALESCE 30 server-side).
      if (serviceId != null) params.set("service_id", String(serviceId));
      const response = await fetch(
        `/api/providers/${providerId}/availability?${params.toString()}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch availability");
      }
      const data = await response.json();
      return {
        time_zone: data.time_zone ?? null,
        availability: data.availability ?? [],
      };
    },
  });
}

// --- owner ↔ provider chat / messaging (Phase 2 ticket 2.5) -----------------
// These wrap the participant-scoped thread/message routes (0031 RLS is the real
// guard). Pattern matches the hooks above: relative fetch("/api/..."), a query key,
// throw on !res.ok. REALTIME = short-interval POLLING (refetchInterval), the
// documented lightweight choice — no Supabase Realtime websocket infra.

// The owner's thread inbox (GET /api/threads?side=owner). Polls every 30s, and only while the inbox
// screen is focused (a hidden screen does not poll).
export function useMyThreads() {
  return useFocusedQuery(
    {
      queryKey: ["threads", "owner"],
      queryFn: async () => {
        const response = await fetch("/api/threads?side=owner");
        if (!response.ok) {
          throw new Error("Failed to fetch conversations");
        }
        const data = await response.json();
        return data.threads ?? [];
      },
    },
    30000,
  );
}

// One thread's messages (GET /api/threads/[id]/messages). Newest-first; polls every
// 8s while open and focused. Disabled until a thread id is known.
export function useThreadMessages(threadId) {
  return useFocusedQuery({
    queryKey: ["thread-messages", threadId],
    enabled: threadId != null,
    queryFn: async () => {
      const response = await fetch(
        `/api/threads/${encodeURIComponent(threadId)}/messages?limit=50`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch messages");
      }
      const data = await response.json();
      return data.messages ?? [];
    },
  }, 8000);
}

// Start (or reuse) a thread with a provider (POST /api/threads). Idempotent — returns
// the existing thread if one already exists. Invalidates the owner inbox on success.
export function useStartThread() {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ providerId, booking_id? }) → { thread, reused }
    mutationFn: async (body) => {
      const response = await fetch("/api/threads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to start conversation");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["threads", "owner"] });
    },
  });
}

// Send a message (POST /api/threads/[id]/messages). body { body?, attachment_url? }.
// Refetches this thread's messages + the inbox + the unread badge.
export function useSendMessage(threadId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) => {
      const response = await fetch(
        `/api/threads/${encodeURIComponent(threadId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to send message");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["thread-messages", threadId] });
      queryClient.invalidateQueries({ queryKey: ["threads", "owner"] });
      queryClient.invalidateQueries({ queryKey: ["threads", "unread"] });
    },
  });
}

// Mark a thread read (POST /api/threads/[id]/read). Clears the caller's unread.
export function useMarkThreadRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (threadId) => {
      const response = await fetch(
        `/api/threads/${encodeURIComponent(threadId)}/read`,
        { method: "POST" },
      );
      if (!response.ok) {
        throw new Error("Failed to mark read");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["threads", "owner"] });
      queryClient.invalidateQueries({ queryKey: ["threads", "unread"] });
      // Business inbox too: else the thread keeps its unread border/count until the next poll.
      queryClient.invalidateQueries({ queryKey: ["threads", "provider"] });
    },
  });
}

// The owner's total unread message count (GET /api/threads/unread-count?side=owner).
// Drives the Messages badge. Polls every 30s while the screen that shows the badge is focused (it used to
// poll from every mounted-but-hidden tab too: 32k runs in the audit window).
export function useUnreadCount() {
  return useFocusedQuery(
    {
      queryKey: ["threads", "unread"],
      queryFn: async () => {
        const response = await fetch("/api/threads/unread-count?side=owner");
        if (!response.ok) {
          throw new Error("Failed to fetch unread count");
        }
        const data = await response.json();
        return data.unread_count ?? 0;
      },
    },
    30000,
  );
}

// Create a provider — the caller becomes its active 'owner' (POST /api/providers, the
// canonical create endpoint). The backend lazily creates the caller's user_profiles row
// (so a brand-new account with no pet can onboard), atomically creates provider + owner
// provider_staff + provider_capabilities under RLS, and returns { provider } (status 201,
// status 'draft'). Body { name, provider_type, capabilities?, bio? } — name + provider_type
// required; capabilities[] is the MULTI-service set (ticket 2.15) the backend validates
// against ALLOWED_CAPABILITIES and persists into provider_capabilities, so the business
// surfaces under every service it offers. On success we invalidate the useMyProviders key
// so the new business appears immediately. Mirrors the web onboarding
// (apps/web/src/app/provider/components/CreateProviderForm.jsx).
export function useCreateProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ name, provider_type, capabilities?, bio? }) → provider
    mutationFn: async (body) => {
      const response = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        // Surface the backend's 400/401 message rather than swallowing it.
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to create your business");
      }
      const data = await response.json();
      return data.provider;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["providers", "mine"] });
    },
  });
}

// Create the provider's primary location (ticket 2.81) — POST /api/providers/[id]/locations.
// Mobile onboarding drops a map pin (LocationField), so this persists { name?, address?, lat, lng }
// on a real provider_locations row right after the provider is created. Owner|admin only server-side
// (the creator is the owner). Best-effort from the caller: a failed location write must NOT undo a
// successfully-created business, so callers swallow its error and still show the success state.
export function useCreateProviderLocation() {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ providerId, name?, address?, lat?, lng? }) → location
    mutationFn: async ({ providerId, ...body }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/locations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to save your location");
      }
      const data = await response.json();
      return data.location;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["providers", "mine"] });
    },
  });
}

// --- magic onboarding: enrichment + apply (Phase 2 ticket 2.83) --------------
// The wizard creates the provider draft, then PROPOSES a profile from its links (+ an uploaded
// price-list document) via the confirm-first enrichment seam (2.21 + 2.82). The /enrich routes write
// NOTHING; the provider edits the draft and saves through these existing owner-identity routes. All
// degrade cleanly: a 503 ("not set up yet") just yields an empty draft → fully manual onboarding.

// POST /api/providers/[id]/enrich — proposed { draft, sources } from the provider's stored links.
export function useEnrichProvider() {
  return useMutation({
    mutationFn: async (providerId) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/enrich`,
        { method: "POST" },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        const err = new Error(error.error || "Enrichment failed");
        err.status = response.status;
        throw err;
      }
      return response.json(); // { draft, sources, applied:false }
    },
  });
}

// POST /api/providers/[id]/enrich/document — proposed { draft:{services,products} } from an uploaded
// price-list/menu (already stored via the Storage upload path; we pass { url, filename, mimeType }).
export function useEnrichProviderDocument() {
  return useMutation({
    mutationFn: async ({ providerId, ...file }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/enrich/document`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(file),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        const err = new Error(error.error || "Document enrichment failed");
        err.status = response.status;
        throw err;
      }
      return response.json(); // { draft:{services,products}, applied:false }
    },
  });
}

// PATCH /api/providers/[id] — apply edited profile fields (e.g. the enriched bio/description).
export function useUpdateProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ providerId, ...fields }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(fields),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update your business");
      }
      const data = await response.json();
      return data.provider;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["providers", "mine"] });
    },
  });
}

// POST /api/providers/[id]/services — create one accepted service from the proposed catalog.
export function useCreateProviderService() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ providerId, ...service }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/services`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(service),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to add service");
      }
      const data = await response.json();
      return data.service;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["providers", "mine"] });
    },
  });
}

// --- telehealth — vet video consults (Phase 2 ticket 2.18) -------------------
// The consult IS a normal booking (useBookProvider({ capability: 'telehealth' })) +
// payment + chat; the only telehealth-specific owner surfaces are the consult LIST and
// JOIN. Discovery reuses useDiscoverProviders('telehealth').

// The OWNER's video consults for a pet (GET /api/pets/[id]/telehealth-sessions). Polls
// every 30s so a session the vet just created/started appears. Disabled until a pet id is
// known. Empty → [].
export function useTelehealthSessions(petId) {
  return useQuery({
    queryKey: ["telehealth-sessions", "owner", petId],
    enabled: petId != null,
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/telehealth-sessions`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch consults");
      }
      const data = await response.json();
      return data.sessions ?? [];
    },
  });
}

// JOIN a consult (POST /api/providers/[id]/telehealth/sessions/[sessionId]/join). Returns
// { joinUrl, token, session }. Surfaces the backend's clean 503 ("Video consults aren't set
// up yet") so the UI shows the right state instead of crashing. Invalidates the consult list
// so a status flip (→ in_progress) shows.
//
// Sends the device's own local wall-clock (?today=&nowTime=, mirroring useMyBookings' ?today=
// convention) so the server's owner early-join gate can compare against it — appointment_date/
// appointment_time have no timezone stored anywhere, so this must come from the caller's
// clock, never the server's UTC now(). A 425 (too early) is re-thrown as a distinguishable
// `notReady` error so the UI can show a friendly "not time yet" message instead of a generic
// failure (see telehealth.jsx's ConsultCard).
export function useJoinTelehealth() {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ providerId, sessionId, petId? }) → { joinUrl, token, session }
    mutationFn: async ({ providerId, sessionId }) => {
      const now = new Date();
      const qs = `?today=${encodeURIComponent(toCanonicalDate(now))}&nowTime=${encodeURIComponent(toCanonicalTime(now))}`;
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/telehealth/sessions/${encodeURIComponent(sessionId)}/join${qs}`,
        { method: "POST" },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        if (response.status === 425) {
          const notReadyError = new Error(error.error || "Not time to join yet");
          notReadyError.notReady = true;
          notReadyError.availableAt = error.availableAt;
          throw notReadyError;
        }
        throw new Error(error.error || "Couldn't join the consult");
      }
      return response.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["telehealth-sessions", "owner", variables?.petId],
      });
    },
  });
}

// --- business mode v2: provider-side messaging (mobile Business → Messages tab) -----
// The SAME thread/message infra as owner side, read from the PROVIDER perspective. Both
// hooks REQUIRE a providerId (the active business) — the endpoints 400 without it — and
// key by it so switching the active provider re-queries. The per-thread message read/send/
// mark-read layer is side-agnostic (thread-id scoped, RLS-gated), so those hooks are reused
// as-is; only the INBOX + UNREAD COUNT take a side.

// The active provider's thread inbox (GET /api/threads?side=provider&providerId=). Each row
// carries the OWNER (customer) as the other party (owner_name/owner_avatar_url/owner_user_id)
// + unread_count (caller-relative). Polls every 15s. Disabled until a providerId is known.
export function useProviderThreads(providerId) {
  return useQuery({
    queryKey: ["threads", "provider", providerId],
    enabled: providerId != null,
    refetchInterval: 15000,
    queryFn: async () => {
      const response = await fetch(
        `/api/threads?side=provider&providerId=${encodeURIComponent(providerId)}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch conversations");
      }
      const data = await response.json();
      return data.threads ?? [];
    },
  });
}

// The active provider's total unread message count (GET /api/threads/unread-count?side=
// provider&providerId=). Drives the Messages badge + the Today "unread" glance. Polls every
// 30s. Disabled until a providerId is known.
export function useProviderUnreadCount(providerId) {
  return useQuery({
    queryKey: ["threads", "unread", "provider", providerId],
    enabled: providerId != null,
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await fetch(
        `/api/threads/unread-count?side=provider&providerId=${encodeURIComponent(providerId)}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch unread count");
      }
      const data = await response.json();
      return data.unread_count ?? 0;
    },
  });
}

// The providers the current user is ACTIVE STAFF of (GET /api/providers). Used by the
// walker workspace to find the walker-capable businesses they work for. Empty → [].
export function useMyProviders() {
  return useQuery({
    queryKey: MY_PROVIDERS_QUERY_KEY,
    queryFn: () => fetchMyProviders(),
  });
}

// A provider's booking INBOX (GET /api/providers/[id]/bookings) — the walker reads the
// walks owners booked so they can check in. Optional ?booking_status= filter. Disabled
// until a provider id is known; polls every 20s. Empty → [].
export function useProviderBookings(providerId, { bookingStatus } = {}) {
  return useQuery({
    queryKey: ["provider-bookings", providerId, bookingStatus ?? "all"],
    enabled: providerId != null,
    refetchInterval: 20000,
    queryFn: async () => {
      const qs = bookingStatus
        ? `?booking_status=${encodeURIComponent(bookingStatus)}`
        : "";
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/bookings${qs}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch bookings");
      }
      const data = await response.json();
      return data.bookings ?? [];
    },
  });
}

// Act on ONE booking (PATCH /api/providers/[id]/bookings/[appointmentId]) — the operational
// confirm/decline/cancel/assign/complete the front desk uses (business mode v2 Bookings tab).
// Body is ACTION-based: { action, staffUserId? }. The backend enforces the legal transitions
// (e.g. confirm only from 'requested', and 409 'unpaid' when an order isn't paid) and surfaces
// its message verbatim. On success we invalidate this provider's booking inbox so the row's new
// status shows immediately. Mirrors the web dashboard's useBookingAction.
export function useBookingAction(providerId) {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ appointmentId, action, staffUserId? }) → { booking, refund? }
    mutationFn: async ({ appointmentId, action, staffUserId }) => {
      const hasStaff =
        staffUserId !== undefined && staffUserId !== null && staffUserId !== "";
      const body = hasStaff ? { action, staffUserId } : { action };
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/bookings/${encodeURIComponent(appointmentId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Couldn't update the booking");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["provider-bookings", providerId],
      });
    },
  });
}

// The active provider's RECEIVED adoption applications (GET /api/providers/[id]/adoption-
// applications). The backend gates the 'adoption' capability, so this must only run for an
// adoption-capable provider — callers pass { enabled: capabilities.includes('adoption') }. Each
// row carries listing/applicant context + status; the Today glance counts the PENDING ones
// client-side. Polls every 30s. Empty → [].
export function useProviderAdoptionApplications(providerId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ["provider-adoption-applications", providerId],
    enabled: providerId != null && enabled,
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/adoption-applications`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch applications");
      }
      const data = await response.json();
      return data.applications ?? [];
    },
  });
}

// Review an adoption application (PATCH /api/providers/[id]/adoption-applications/[applicationId]).
// mutateAsync({ applicationId, status }) with status ∈ under_review | approved | declined. APPROVAL
// is atomic + irreversible: the server (app_approve_adoption) creates the adopter's pet and marks
// the listing adopted; a non-approvable application → 409 (surfaced as a friendly message by the
// caller). Mirrors the web useReviewAdoptionApplication. On success invalidates this provider's
// applications list so the reviewed row reflects its new status. Same conventions as the mutations
// above: relative fetch, throw on !res.ok.
export function useReviewProviderAdoptionApplication(providerId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ applicationId, status }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/adoption-applications/${encodeURIComponent(applicationId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        // Preserve the HTTP status so the screen can tell "already decided" (409) apart from
        // a generic failure.
        const err = new Error(error.error || "Couldn't update the application");
        err.status = response.status;
        throw err;
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["provider-adoption-applications", providerId],
      });
    },
  });
}

// Open (or reuse) a chat thread WITH an adoption applicant, from the business review screen
// (ticket A3). POST /api/providers/[id]/adoption-applications/[applicationId]/thread — the only
// PROVIDER-initiated thread start; the server puts the applicant as owner and gates on active
// staff. Idempotent (double-tap safe): the general thread is reused if it exists. Returns
// { thread }. Same conventions as the mutations above: relative fetch, throw on !res.ok.
export function useOpenAdoptionApplicantThread(providerId) {
  return useMutation({
    // mutateAsync({ applicationId }) → { thread, reused }
    mutationFn: async ({ applicationId }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/adoption-applications/${encodeURIComponent(applicationId)}/thread`,
        { method: "POST" },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Couldn't open the conversation");
      }
      return response.json();
    },
  });
}

// --- dog walking — live GPS sessions (Phase 2 ticket 2.7) -------------------
// These wrap the walk-session routes (0033 participant RLS is the real guard). LIVE
// TRACKING = short-interval POLLING (refetchInterval) — the SAME lightweight choice chat
// used in 2.5, not Supabase Realtime (documented in the migration). Pattern matches the
// hooks above: relative fetch("/api/..."), a query key, throw on !res.ok.

// The OWNER's walk sessions for a pet (GET /api/pets/[id]/walk-sessions). When `live`,
// polls every 5s so the owner watches the route grow during an in_progress walk; when not
// live (just reading reports), no polling. Disabled until a pet id is known.
export function useWalkSessions(petId, { live = false } = {}) {
  return useQuery({
    queryKey: ["walk-sessions", "owner", petId],
    enabled: petId != null,
    refetchInterval: live ? 5000 : false,
    queryFn: async () => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/walk-sessions`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch walk sessions");
      }
      const data = await response.json();
      return data.sessions ?? [];
    },
  });
}

// The WALKER's own assigned sessions for a provider (GET /api/providers/[id]/walk-sessions).
// Polls every 10s. Disabled until a provider id is known.
export function useMyWalkSessions(providerId, { status } = {}) {
  return useQuery({
    queryKey: ["walk-sessions", "walker", providerId, status ?? "all"],
    enabled: providerId != null,
    refetchInterval: 10000,
    queryFn: async () => {
      const qs = status ? `?status=${encodeURIComponent(status)}` : "";
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-sessions${qs}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch walk sessions");
      }
      const data = await response.json();
      return data.sessions ?? [];
    },
  });
}

// The walker's FINISHED walk history (ticket B5) — past sessions newest-first, each carrying the
// route, distance/duration, pet_name, photos, and (from B3) the pickup point. Reuses the walker
// sessions endpoint with status=finished; unlike the live list it does NOT poll. Disabled until a
// provider id is known.
export function useWalkerWalkHistory(providerId) {
  return useQuery({
    queryKey: ["walk-sessions", "walker", providerId, "history"],
    enabled: providerId != null,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-sessions?status=finished`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch walk history");
      }
      const data = await response.json();
      return data.sessions ?? [];
    },
  });
}

// Walker CHECKS IN — creates an in_progress session for the pet
// (POST /api/providers/[id]/pets/[petId]/walk-sessions). Invalidates the walker list.
export function useCheckInWalk() {
  const queryClient = useQueryClient();
  return useMutation({
    // mutateAsync({ providerId, petId, booking_id? }) → { session }
    mutationFn: async ({ providerId, petId, ...body }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/pets/${encodeURIComponent(petId)}/walk-sessions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to start walk");
      }
      return response.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["walk-sessions", "walker", variables?.providerId],
      });
    },
  });
}

// Walker posts GPS points (PATCH ?action=track) — THROTTLED writes during the walk.
// mutateAsync({ providerId, sessionId, points:[{lat,lng,t}], distance_m? }).
export function useTrackWalk() {
  return useMutation({
    mutationFn: async ({ providerId, sessionId, ...body }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-sessions/${encodeURIComponent(sessionId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "track", ...body }),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update walk");
      }
      return response.json();
    },
  });
}

// Walker FINISHES — writes the report (PATCH ?action=finish), which the backend routes
// into the pet's health timeline. mutateAsync({ providerId, sessionId, distance_m?,
// duration_s?, potty_pee?, potty_poo?, notes?, photo_urls? }). Invalidates the walker list
// + the owner's walk sessions + the pet health surfaces.
export function useFinishWalk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ providerId, sessionId, ...body }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-sessions/${encodeURIComponent(sessionId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "finish", ...body }),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to finish walk");
      }
      return response.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["walk-sessions", "walker", variables?.providerId],
      });
      queryClient.invalidateQueries({ queryKey: ["walk-sessions", "owner"] });
      queryClient.invalidateQueries({ queryKey: ["health", "walk-logs"] });
      queryClient.invalidateQueries({ queryKey: ["health", "timeline"] });
    },
  });
}

// --- walker "Available now" live presence (Phase 2 ticket B1) -----------------
// A walker business flips a live "Accepting walks now" flag (separate from the recurring
// availability windows). GET returns { accepting, expires_at } with the expiry already
// evaluated server-side; PUT (active walker staff) upserts, stamping an 8h auto-expiry on
// enable and clearing it on disable. Degrades clean when unmigrated (GET → accepting:false).

// Read a provider's live "accepting walks now" status. Disabled until a provider id is known.
// Refetches every 60s so a self-expired toggle flips to off without a manual refresh.
export function useProviderLiveAvailability(providerId) {
  return useQuery({
    queryKey: ["provider-live-availability", providerId],
    enabled: providerId != null,
    refetchInterval: 60000,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/live-availability`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch live availability");
      }
      return response.json(); // { accepting, expires_at }
    },
  });
}

// Toggle a provider's live "accepting walks now" status (PUT). Optimistic: flips the cached
// value immediately, then invalidates the GET so the server's authoritative expires_at lands.
// mutateAsync({ providerId, accepting, lat?, lng? }).
export function useSetProviderLiveAvailability(providerId) {
  const queryClient = useQueryClient();
  const key = ["provider-live-availability", providerId];
  return useMutation({
    mutationFn: async ({ accepting, lat, lng }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/live-availability`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accepting, lat, lng }),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update live availability");
      }
      return response.json();
    },
    onMutate: async ({ accepting }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old) => ({
        ...(old ?? {}),
        accepting: accepting === true,
      }));
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(key, context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

// --- walk packages + prepaid credit balance (Phase 2 ticket B2) --------------
// A walker sells prepaid walk packs; an owner buys one → a credit balance scoped per
// owner↔provider, usable across the owner's pets. Packages themselves ride on the provider
// public profile (useProviderProfile → data.walk_packages). These hooks cover the OWNER's
// balance read + the purchase (which hands off to the same payment surface as the shop).

// The owner's remaining prepaid walk balance with a provider (GET /api/providers/[id]/walk-credits).
// Degrades to { remaining: 0 } server-side when unmigrated. Disabled until a provider id is known.
export function useWalkCredits(providerId) {
  return useQuery({
    queryKey: ["walk-credits", providerId],
    enabled: providerId != null,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-credits`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch walk credits");
      }
      return response.json(); // { remaining }
    },
  });
}

// Buy a walk package (POST /api/pets/[id]/walk-package-checkout). Returns { order, checkoutUrl, … }
// — the caller opens the checkoutUrl (same handoff as the shop). Credits are granted on PAID, so we
// don't optimistically bump the balance; the balance refetches when the paid webhook lands.
// mutateAsync({ petId, provider_id, walk_package_id, rail }).
export function useBuyWalkPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ petId, ...body }) => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/walk-package-checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to start checkout");
      }
      return response.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["walk-credits", variables?.provider_id] });
    },
  });
}

// --- QR pickup: redeem a credit at handover (Phase 2 ticket B3) ---------------
// The owner shows a short-lived signed QR; the walker scans it → one atomic action deducts a
// credit, checks in the walk, and captures the pickup GPS.

// The owner's pickup token for (pet, provider) (GET /api/pets/[id]/walk-pickup-token?provider_id=).
// Refetches every 4 min so the rendered QR refreshes before its ~5-min TTL. Disabled until both ids
// are known (e.g. the QR sheet is closed).
export function useWalkPickupToken(petId, providerId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ["walk-pickup-token", petId, providerId],
    enabled: enabled && petId != null && providerId != null,
    refetchInterval: 4 * 60 * 1000,
    staleTime: 0,
    queryFn: async () => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/walk-pickup-token?provider_id=${encodeURIComponent(providerId)}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch pickup token");
      }
      return response.json(); // { token, expires_at, ttl_seconds }
    },
  });
}

// The walker redeems a scanned pickup token (POST /api/providers/[id]/walk-pickup/redeem).
// Returns { session_id }. On 409 the thrown error carries status=409 so the UI can show the
// "no walks left" message distinctly. mutateAsync({ token, lat, lng }).
export function useRedeemWalkPickup(providerId) {
  return useMutation({
    mutationFn: async ({ token, lat, lng }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-pickup/redeem`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, lat, lng }),
        },
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const err = new Error(data.error || "Failed to redeem pickup");
        err.status = response.status;
        err.code = data.code;
        throw err;
      }
      return response.json(); // { session_id }
    },
  });
}

// --- walk requests — "request a walk" from a specific walker (ticket C1) ------
// Pattern matches the hooks above: relative fetch("/api/..."), a query key, throw on !res.ok.

// The OWNER's own walk requests + live status (GET /api/walk-requests). Each row carries
// is_live, target_provider_name, accepted_provider_name, pet_name, status. Polls so an
// acceptance shows without a manual refresh.
export function useMyWalkRequests() {
  return useQuery({
    queryKey: ["walk-requests", "owner"],
    refetchInterval: 20000,
    queryFn: async () => {
      const response = await fetch("/api/walk-requests");
      if (!response.ok) {
        throw new Error("Failed to fetch walk requests");
      }
      const data = await response.json();
      return data.requests ?? [];
    },
  });
}

// The OWNER creates a request for a SPECIFIC walker (POST /api/walk-requests). mutateAsync({
// pet_id, target_provider_id, note?, when_type, scheduled_at?, pickup_lat?, pickup_lng? }) →
// { request }. Surfaces the backend message. Invalidates the owner's request list.
export function useCreateWalkRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) => {
      const response = await fetch("/api/walk-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to request a walk");
      }
      return response.json(); // { request }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["walk-requests", "owner"] });
    },
  });
}

// The OWNER cancels their own still-open request (PATCH /api/walk-requests/[id]).
// mutateAsync({ requestId }) → { request }. Invalidates the owner's request list.
export function useCancelWalkRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ requestId }) => {
      const response = await fetch(
        `/api/walk-requests/${encodeURIComponent(requestId)}`,
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to cancel request");
      }
      return response.json(); // { request }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["walk-requests", "owner"] });
    },
  });
}

// The WALKER's incoming open targeted requests (GET /api/providers/[id]/walk-requests?status=open).
// Each row carries pet_name, owner_name, when_type, scheduled_at, note. Disabled until a provider
// id is known. Polls so a new request appears without a manual refresh.
export function useProviderWalkRequests(providerId) {
  return useQuery({
    queryKey: ["walk-requests", "provider", providerId, "open"],
    enabled: providerId != null,
    refetchInterval: 20000,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-requests?status=open`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch walk requests");
      }
      const data = await response.json();
      return data.requests ?? [];
    },
  });
}

// The WALKER accepts an incoming request (POST /api/providers/[id]/walk-requests/[requestId]/accept).
// Returns { request, thread_id, booking_id }; the accept atomically creates a confirmed walker
// booking. On 409 the thrown error carries status=409 + code='already_taken' so the UI can show a
// distinct "no longer available" message. mutateAsync({ requestId }). Invalidates the walker's
// incoming list AND the walker agenda (the accept created a booking that must show there).
export function useAcceptWalkRequest(providerId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ requestId }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-requests/${encodeURIComponent(requestId)}/accept`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const err = new Error(data.error || "Failed to accept request");
        err.status = response.status;
        err.code = data.code;
        throw err;
      }
      return response.json(); // { request, thread_id, booking_id }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["walk-requests", "provider", providerId] });
      queryClient.invalidateQueries({ queryKey: ["provider-bookings", providerId] });
    },
  });
}

// The WALKER's NEARBY broadcast requests (ticket C2 — GET /api/providers/[id]/walk-requests?scope=
// broadcast): open "find a walker now" requests within radius of this walker's live point, only while
// the walker is accepting-now (B1). Each row carries pet_name, owner_name, distance_km, note. Disabled
// until a provider id is known. Polls so a new nearby request appears without a manual refresh.
export function useNearbyWalkRequests(providerId) {
  return useQuery({
    queryKey: ["walk-requests", "provider", providerId, "broadcast"],
    enabled: providerId != null,
    refetchInterval: 20000,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/walk-requests?scope=broadcast`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch nearby walk requests");
      }
      const data = await response.json();
      return data.requests ?? [];
    },
  });
}

// --- daycare & boarding — capacity-managed stays (Phase 2 ticket 2.8) --------
// These wrap the daycare-stay routes (0034 owner-FOR-ALL + provider-via-grant RLS is the
// real guard). Pattern matches the hooks above: relative fetch("/api/..."), a query key,
// throw on !res.ok.

// The OWNER's daycare stays for a pet (GET /api/pets/[id]/daycare-stays). Each stay carries
// its daily report_cards + the vaccine_status (pass/fail + missing) computed from the
// owner's own pet_vaccinations. Disabled until a pet id is known. Polls every 30s so a new
// report card / check-in shows without a manual refresh.
export function useDaycareStays(petId) {
  return useQuery({
    queryKey: ["daycare-stays", "owner", petId],
    enabled: petId != null,
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/daycare-stays`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch daycare stays");
      }
      const data = await response.json();
      return data.stays ?? [];
    },
  });
}

// Owner BOOKS a stay (POST /api/pets/[id]/daycare-stays). The backend enforces capacity /
// overbook prevention (clean 409) + the daycare capability gate. mutateAsync({ petId,
// provider_id, location_id?, start_date, end_date, feeding_instructions?, med_instructions?,
// booking_id? }) → { stay, vaccine_status }. Invalidates the owner's stays.
export function useBookDaycareStay() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ petId, ...body }) => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/daycare-stays`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        // Surface the backend's 400/403/409 message (incl. "fully booked for those dates").
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to book stay");
      }
      return response.json(); // { stay, vaccine_status }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["daycare-stays", "owner", variables?.petId],
      });
    },
  });
}

// --- pet sitting (Phase 2 ticket 2.9) ---------------------------------------
// The owner reads their pet's SITTING VISIT updates; the sitter (provider-side) reads
// their OWN assigned visits and logs/edits them. Booking a sitting service reuses
// useBookProvider({ capability: 'sitter', meet_and_greet? }); coordination reuses chat
// (2.5). RLS (0035) is the real participant guard — visit media stays participant-only.

// Owner: the active pet's sitting visit updates (GET /api/pets/[id]/sitting-visits).
// Polls every 30s so a freshly-posted sitter update appears. Empty → []. Newest first.
export function useSittingVisits(petId) {
  return useQuery({
    queryKey: ["sitting-visits", "owner", petId],
    enabled: petId != null,
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/sitting-visits`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch sitting visits");
      }
      const data = await response.json();
      return data.visits ?? [];
    },
  });
}

// Sitter (provider-side): the caller's OWN assigned visits for a provider
// (GET /api/providers/[id]/sitting-visits[?status=]). Polls every 30s. Empty → [].
export function useMySittingVisits(providerId, { status } = {}) {
  return useQuery({
    queryKey: ["sitting-visits", "provider", providerId, status ?? "all"],
    enabled: providerId != null,
    refetchInterval: 30000,
    queryFn: async () => {
      const qs = status ? `?status=${encodeURIComponent(status)}` : "";
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/sitting-visits${qs}`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch sitting visits");
      }
      const data = await response.json();
      return data.visits ?? [];
    },
  });
}

// Sitter logs a new per-visit update (POST /api/providers/[id]/sitting-visits). The
// backend gates capability('sitter') + assertCareAccess('health_logs_write') and assigns
// the visit to the caller. mutateAsync({ providerId, pet_id, booking_id?, visit_at?,
// status?, notes?, photo_urls?, video_urls?, check_in_lat?, check_in_lng? }) → { visit }.
export function useLogSittingVisit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ providerId, ...body }) => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/sitting-visits`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to log visit");
      }
      return response.json(); // { visit }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["sitting-visits", "provider", variables?.providerId],
      });
    },
  });
}

// --- training (Phase 2 ticket 2.10) -----------------------------------------
// The PROVIDER training service (HIRING a trainer) — DISTINCT from the consumer self-
// Training tab (static content, no DB). The owner books a 1:1 / group class / program and
// reads their pet's PROGRESS + VIDEO LESSONS; the trainer logs progress (web dashboard).
// Booking a training service reuses useBookProvider({ capability: 'trainer' }); RLS (0036)
// is the real guard — the owner sees their OWN pet's progress only.

// Owner: the active pet's TRAINING PROGRAM enrollments (GET /api/pets/[id]/training-
// programs), each with its per-session progress + video lessons. Polls every 30s so a
// freshly-logged progress note appears. Empty → []. Newest first.
export function useTrainingPrograms(petId) {
  return useQuery({
    queryKey: ["training-programs", "owner", petId],
    enabled: petId != null,
    refetchInterval: 30000,
    queryFn: async () => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/training-programs`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch training programs");
      }
      const data = await response.json();
      return data.programs ?? [];
    },
  });
}

// Owner: a trainer's bookable GROUP CLASSES (GET /api/providers/[id]/training-sessions?
// kind=group_class). Published-provider sessions are public-readable (RLS 0036). Each
// class carries attendee_count + capacity so the UI can show "X / N seats". Empty → [].
export function useTrainingClasses(providerId) {
  return useQuery({
    queryKey: ["training-classes", providerId],
    enabled: providerId != null,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/training-sessions?kind=group_class`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch classes");
      }
      const data = await response.json();
      return data.sessions ?? [];
    },
  });
}

// Owner ENROLLS in a program / books a 1:1 course (POST /api/pets/[id]/training-programs).
// The backend gates the trainer capability. mutateAsync({ petId, provider_id, service_id?,
// title*, total_sessions?, booking_id? }) → { program }. Invalidates the owner's programs.
export function useEnrollTrainingProgram() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ petId, ...body }) => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/training-programs`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to enroll");
      }
      return response.json(); // { program }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["training-programs", "owner", variables?.petId],
      });
    },
  });
}

// Owner JOINS a group class for their pet (POST /api/pets/[id]/training-classes). The
// backend enforces GROUP-CLASS CAPACITY (clean 409 "This class is full"). mutateAsync({
// petId, session_id*, booking_id? }) → { progress }. Invalidates the owner's programs +
// the class list (so the seat count refreshes).
export function useJoinTrainingClass() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ petId, ...body }) => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/training-classes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        // Surface the backend's 400/403/409 message (incl. "This class is full").
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to join class");
      }
      return response.json(); // { progress }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["training-programs", "owner", variables?.petId],
      });
      queryClient.invalidateQueries({ queryKey: ["training-classes"] });
    },
  });
}

// ── Shop / e-commerce (ticket 2.11) ─────────────────────────────────────────────
// REUSE the shared discovery (useDiscoverProviders('shop')) for the shop list. The hooks
// below cover the owner's CATALOG browse, CART CHECKOUT (via the 2.3 payment layer),
// SUBSCRIPTIONS (auto-reorder), and ORDER HISTORY. All real API; empty → empty states.

// A shop provider's CATALOG — its active products (RLS: a published shop's active products
// are readable by any authed). Disabled until a providerId is known. Empty → [].
export function useShopProducts(providerId) {
  return useQuery({
    queryKey: ["shop-products", providerId],
    enabled: providerId != null,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/shop-products`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch products");
      }
      const data = await response.json();
      return data.products ?? [];
    },
  });
}

// The owner's product ORDER HISTORY (GET /api/shop/orders). Empty → [].
export function useShopOrders({ enabled = true } = {}) {
  return useQuery({
    queryKey: ["shop-orders", "owner"],
    enabled,
    queryFn: async () => {
      const response = await fetch(`/api/shop/orders`);
      if (!response.ok) {
        throw new Error("Failed to fetch orders");
      }
      const data = await response.json();
      return data.orders ?? [];
    },
  });
}

// CHECKOUT a cart for a pet (POST /api/pets/[id]/shop-checkout). The backend gates the shop
// capability, refuses out-of-stock + Rx-without-vet lines, builds the order, and hands off to
// the 2.3 payment layer. mutateAsync({ petId, provider_id, items:[{product_id, quantity}],
// rail }) → { order, payment, checkoutUrl, deeplink, qrContent }. Surfaces the backend's
// 409 "Out of stock" / 403 Rx / 503 "payments not configured" message.
export function useShopCheckout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ petId, ...body }) => {
      const response = await fetch(
        `/api/pets/${encodeURIComponent(petId)}/shop-checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Checkout failed");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-orders", "owner"] });
    },
  });
}

// The owner's auto-reorder SUBSCRIPTIONS (GET /api/shop/subscriptions). Empty → [].
export function useShopSubscriptions() {
  return useQuery({
    queryKey: ["shop-subscriptions", "owner"],
    queryFn: async () => {
      const response = await fetch(`/api/shop/subscriptions`);
      if (!response.ok) {
        throw new Error("Failed to fetch subscriptions");
      }
      const data = await response.json();
      return data.subscriptions ?? [];
    },
  });
}

// CREATE an auto-reorder plan (POST /api/shop/subscriptions). mutateAsync({ product_id, plan,
// quantity }) → { subscription }. The backend refuses Rx products. Invalidates the list.
export function useCreateShopSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) => {
      const response = await fetch(`/api/shop/subscriptions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to subscribe");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-subscriptions", "owner"] });
    },
  });
}

// CANCEL / pause / resume a subscription (PATCH /api/shop/subscriptions/[id]).
// mutateAsync({ id, status }) → { subscription }. Invalidates the list.
export function useUpdateShopSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }) => {
      const response = await fetch(
        `/api/shop/subscriptions/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update subscription");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-subscriptions", "owner"] });
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// ADOPTION (ticket 2.12). The owner discovers adoption PLACES via the shared
// useDiscoverProviders('adoption'), browses a place's adoptable dogs (dog-profile format),
// FAVORITES, APPLIES, CHATS (reuse useStartThread), and pays the fee / donates (reuse the 2.3
// payment layer). All real API; empty → empty states. RLS (0038) is the real guard.

// The unified adoption BROWSE (ticket 2.86): every published shelter's AVAILABLE dogs in ONE flat,
// filterable, NEAREST-FIRST list (GET /api/adoption/listings). `filters` is { lat, lng, radius_km,
// gender, size, age_min, age_max, energy_level, good_with_kids, good_with_cats, good_with_dogs,
// vaccination_status, provider_id }. Empty/undefined values are omitted. When lat/lng are present the
// server sorts nearest-first and attaches distance_km; otherwise featured-then-recent. Empty → [].
export function useAdoptableBrowse(filters = {}, { enabled = true } = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  }
  const qs = params.toString();
  return useQuery({
    queryKey: ["adoption-browse", qs],
    enabled,
    queryFn: async () => {
      const response = await fetch(`/api/adoption/listings${qs ? `?${qs}` : ""}`);
      if (!response.ok) {
        throw new Error("Failed to load adoptable dogs");
      }
      const data = await response.json();
      return { listings: data.listings ?? [], sort: data.sort };
    },
    // Availability changes fast (a shelter adds a dog / marks one adopted), so re-entering the
    // Adoption screen — standalone AND the business-profile Adoption tab (2.97), same hook — must
    // always reflect the current list, never the 5-min global cache. Mirrors usePetSocialProfile /
    // useTodayDailyUpdate ("always reflect new posts/follows").
    staleTime: 0,
    refetchOnMount: true,
    refetchOnReconnect: true,
  });
}

// A place's adoptable dogs — its AVAILABLE listings (RLS: a published place's available
// listings are readable by any authed). Disabled until a providerId is known. Empty → [].
export function useAdoptableListings(providerId) {
  return useQuery({
    queryKey: ["adoptable-listings", providerId],
    enabled: providerId != null,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/adoptable-listings`,
      );
      if (!response.ok) {
        throw new Error("Failed to fetch listings");
      }
      const data = await response.json();
      return data.listings ?? [];
    },
  });
}

// A SINGLE adoptable listing — the public single-listing GET (ticket 2.56), used by
// the 2.30 feed deep-link to open exactly that dog (even one not in the currently-
// loaded browse list). Returns the listing only when published + available; a gone/
// adopted/removed dog resolves to `null` (404) so the caller shows the graceful "no
// longer available" notice. Disabled until both ids are known.
export function useAdoptableListing(providerId, listingId) {
  return useQuery({
    queryKey: ["adoptable-listing", providerId, listingId],
    enabled: providerId != null && listingId != null,
    retry: false,
    queryFn: async () => {
      const response = await fetch(
        `/api/providers/${encodeURIComponent(providerId)}/adoptable-listings/${encodeURIComponent(listingId)}`,
      );
      if (response.status === 404) return null; // no longer available
      if (!response.ok) throw new Error("Failed to fetch listing");
      const data = await response.json();
      return data.listing ?? null;
    },
  });
}

// The owner's adoption APPLICATIONS (GET /api/adoption/applications). Empty → [].
export function useMyAdoptionApplications() {
  return useQuery({
    queryKey: ["adoption-applications", "owner"],
    queryFn: async () => {
      const response = await fetch(`/api/adoption/applications`);
      if (!response.ok) {
        throw new Error("Failed to fetch applications");
      }
      const data = await response.json();
      return data.applications ?? [];
    },
  });
}

// APPLY to adopt a listing (POST /api/adoption/applications). mutateAsync({ listing_id,
// answers }) → { application }. Surfaces the backend's 409 "already applied" / "no longer
// available". Invalidates the owner's application list.
export function useApplyForAdoption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) => {
      const response = await fetch(`/api/adoption/applications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to apply");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adoption-applications", "owner"] });
    },
  });
}

// The owner's FAVORITED listings (GET /api/adoption/favorites). Empty → [].
export function useAdoptionFavorites() {
  return useQuery({
    queryKey: ["adoption-favorites", "owner"],
    queryFn: async () => {
      const response = await fetch(`/api/adoption/favorites`);
      if (!response.ok) {
        throw new Error("Failed to fetch favorites");
      }
      const data = await response.json();
      return data.favorites ?? [];
    },
  });
}

// Toggle a favorite (POST / DELETE /api/adoption/favorites). mutateAsync({ listing_id,
// favorited }) — favorited=true POSTs, false DELETEs. Invalidates the favorites list.
export function useToggleAdoptionFavorite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ listing_id, favorited }) => {
      const response = await fetch(`/api/adoption/favorites`, {
        method: favorited ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listing_id }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to update favorite");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adoption-favorites", "owner"] });
    },
  });
}

// A refused checkout as an Error that keeps the server's `code` and HTTP status, so a screen can tell "already paid"
// (409 already_paid: refresh and say so) from a real failure.
function checkoutError(response, body, fallback) {
  const err = new Error(body?.error || fallback);
  err.status = response.status;
  if (body?.code) err.code = body.code;
  return err;
}

// Start a BOOKING payment via the SHARED 2.3 payment layer (POST /api/payments/checkout,
// kind:'booking'). mutateAsync({ provider_id, service_id }) for a service booking, OR
// ({ provider_id, source_ref:'transport:<id>' }) for a transport fare → { order, checkoutUrl, … }.
// The AMOUNT is derived on the SERVER (service payment_policy or the trip fare) — we never send a
// client amount_cents (fail-closed pricing, 2026-08-21), so a tampered amount can't underpay. Used
// by BookingFormModal (deposit/full services, migration 0070) + transport pay-on-confirm. Surfaces
// the backend's 503 / no_payment_required verbatim. Same route the rest of the app uses.
export function useBookingCheckout() {
  return useMutation({
    mutationFn: async (body) => {
      const response = await fetch(`/api/payments/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rail: "mercadopago",
          currency: "ARS",
          kind: "booking",
          ...body,
        }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw checkoutError(response, error, "Couldn't start payment");
      }
      return response.json();
    },
  });
}

// How a person can donate to a place: { mercadopago: bool, transfer: string|null }. mercadopago = the place has
// connected Mercado Pago (the amount is paid there, PawPi takes no commission on a donation); transfer = the
// alias / CBU / CVU the place set in its panel. Neither → the page hides "Donate to this place" (no dead buttons).
// A failed read degrades to neither, never an error on the pet page.
export function useDonationOptions(providerId) {
  return useQuery({
    queryKey: ["donationOptions", String(providerId ?? "")],
    enabled: providerId != null,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/providers/${encodeURIComponent(providerId)}/donation-options`);
      if (!res.ok) return { mercadopago: false, transfer: null };
      const data = await res.json();
      return {
        mercadopago: data?.mercadopago === true,
        transfer: typeof data?.transfer === "string" && data.transfer.trim() ? data.transfer.trim() : null,
      };
    },
  });
}

// Pay an adoption FEE or DONATE to a place via the SHARED 2.3 payment layer (POST
// /api/payments/checkout). mutateAsync({ provider_id, kind, amount_cents, source_ref }) →
// { order, checkoutUrl, deeplink, qrContent }. kind is 'adoption_fee' or 'donation'. Surfaces
// the backend's 503 "payments not configured" so the UI can show the right state. Does NOT
// duplicate payments — same route the rest of the app uses.
export function useAdoptionCheckout() {
  return useMutation({
    mutationFn: async (body) => {
      const response = await fetch(`/api/payments/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rail: "mercadopago", currency: "ARS", ...body }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw checkoutError(response, error, "Checkout failed");
      }
      return response.json();
    },
  });
}

// ── Follow a business (ticket 2.92) ──────────────────────────────────────────
// A signed-in pet owner follows a provider; the provider carries a follower count. All degrade
// cleanly server-side while provider_follows (0083) is unapplied (→ not following / 0 followers).

const providerFollowKey = (providerId) => ["providerFollow", String(providerId ?? "")];

// GET the current user's follow state + the provider's follower count. Disabled until id known.
export function useProviderFollow(providerId) {
  return useQuery({
    queryKey: providerFollowKey(providerId),
    enabled: providerId != null,
    queryFn: async () => {
      const res = await fetch(`/api/providers/${encodeURIComponent(providerId)}/follow`);
      if (!res.ok) throw new Error("Failed to load follow state");
      const data = await res.json();
      return {
        following: !!data.following,
        followersCount: Number(data.followersCount ?? 0),
      };
    },
  });
}

// Optimistic follow/unfollow toggle. Pass the CURRENT `following` value; the cache flips + bumps
// the count immediately, rolls back on error, and re-syncs from the server on settle. Mirrors
// useToggleFollow (pets). Guests are gated in the UI (they never reach this).
export function useToggleProviderFollow(providerId) {
  const queryClient = useQueryClient();
  const key = providerFollowKey(providerId);
  return useMutation({
    mutationFn: async ({ following }) => {
      const res = await fetch(`/api/providers/${encodeURIComponent(providerId)}/follow`, {
        method: following ? "DELETE" : "POST",
      });
      if (!res.ok) throw new Error("Failed to update follow");
      return res.json();
    },
    onMutate: async ({ following }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old) => {
        const base = old ?? { following: false, followersCount: 0 };
        const delta = following ? -1 : 1;
        return {
          following: !following,
          followersCount: Math.max(0, (base.followersCount ?? 0) + delta),
        };
      });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
      queryClient.invalidateQueries({ queryKey: ["followedProviders"] });
    },
  });
}

// The businesses the current user follows (GET /api/providers/following). Empty → [].
export function useFollowedProviders() {
  return useQuery({
    queryKey: ["followedProviders"],
    queryFn: async () => {
      const res = await fetch(`/api/providers/following`);
      if (!res.ok) throw new Error("Failed to load followed businesses");
      const data = await res.json();
      return data.providers ?? [];
    },
  });
}
