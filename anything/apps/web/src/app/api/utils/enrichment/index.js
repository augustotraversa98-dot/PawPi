// enrichment — the provider-agnostic, dormant-safe seam that PROPOSES a draft from a
// provider's links (Phase 2 ticket 2.21). It NEVER writes provider data — the route returns
// the draft and the provider applies it via the existing owner-identity save routes.
//
// Sources (each best-effort + behind its own env key; one failing source never fails the run):
//   - fetchWebsiteSummary(url): fetch the site HTML through the public-page SSRF guard, strip to readable text,
//     derive a short description; with ANTHROPIC_API_KEY set, structure it into services/products/hours.
//   - fetchGooglePlace(mapsUrlOrQuery): Google Places Details (hours/address/phone/photos)
//     behind GOOGLE_PLACES_API_KEY.
//   - IG/FB are NOT scraped (auth-walled / ToS) — the stored links are carried through only.

import { placesConfig, anthropicConfig } from "./config";
import { fetchPublicPage, pageToText } from "./publicFetch";
import { proposeBusinessDraft } from "./businessDraft";

/**
 * fetchWebsiteSummary(url) → { description, services, products, hours, phone, address } | null.
 * Returns null on no url / a refused or failed fetch (best-effort — never throws to the caller).
 * The page is fetched through ./publicFetch (SSRF guard: public addresses only, checked at connect time, redirects
 * re-checked, size + time capped). With ANTHROPIC_API_KEY set, the page text is structured by Claude into a proposed
 * catalog + hours (./businessDraft); without it only the meta description / first words are proposed.
 */
export async function fetchWebsiteSummary(url, { fetchPage = fetchPublicPage, callModel } = {}) {
  if (!url || typeof url !== "string") return null;
  try {
    const page = await fetchPage(url);
    const { description: meta, text } = pageToText(page.html);
    const plain = { description: (meta || text).slice(0, 400) || null, services: [], products: [], hours: null, phone: null, address: null };
    if (!anthropicConfig()) return plain;
    const { draft, degraded } = await proposeBusinessDraft({ text, kind: "website", url: page.url }, { callModel });
    if (degraded) return plain;
    return {
      description: draft.description || plain.description,
      services: draft.services,
      products: draft.products,
      hours: draft.hours.length ? draft.hours : null,
      phone: draft.phone,
      address: draft.address,
    };
  } catch {
    return null; // best-effort: a failing source doesn't fail the whole enrich call
  }
}

// Extract a Places query from a Google Maps URL (a place name / "q=" param), else use the
// raw string as the query.
function placeQueryFromUrl(mapsUrlOrQuery) {
  if (!mapsUrlOrQuery) return null;
  const s = String(mapsUrlOrQuery);
  const q = s.match(/[?&]q=([^&]+)/);
  if (q) return decodeURIComponent(q[1].replace(/\+/g, " "));
  const place = s.match(/\/place\/([^/]+)/);
  if (place) return decodeURIComponent(place[1].replace(/\+/g, " "));
  return s;
}

/**
 * fetchGooglePlace(mapsUrlOrQuery) → { address, phone, hours, lat, lng, photos } | null.
 * Skips cleanly (returns null) when GOOGLE_PLACES_API_KEY is unset. Best-effort.
 */
export async function fetchGooglePlace(mapsUrlOrQuery, { fetchImpl = fetch } = {}) {
  const cfg = placesConfig();
  if (!cfg) return null;
  const query = placeQueryFromUrl(mapsUrlOrQuery);
  if (!query) return null;
  try {
    // Find Place → then Details. (Endpoints kept minimal; a real impl may cache/normalize.)
    const findUrl =
      `https://maps.googleapis.com/maps/api/place/findplacefromtext/json` +
      `?input=${encodeURIComponent(query)}&inputtype=textquery&fields=place_id&key=${cfg.apiKey}`;
    const found = await (await fetchImpl(findUrl)).json();
    const placeId = found?.candidates?.[0]?.place_id;
    if (!placeId) return null;
    const detailsUrl =
      `https://maps.googleapis.com/maps/api/place/details/json` +
      `?place_id=${placeId}&fields=formatted_address,formatted_phone_number,opening_hours,geometry,photos&key=${cfg.apiKey}`;
    const details = (await (await fetchImpl(detailsUrl)).json())?.result ?? {};
    return {
      address: details.formatted_address ?? null,
      phone: details.formatted_phone_number ?? null,
      hours: details.opening_hours?.weekday_text ?? null,
      lat: details.geometry?.location?.lat ?? null,
      lng: details.geometry?.location?.lng ?? null,
      photos: (details.photos ?? [])
        .slice(0, 5)
        .map((p) => p.photo_reference)
        .filter(Boolean),
    };
  } catch {
    return null;
  }
}

/**
 * buildEnrichmentDraft(provider, opts) → { draft, sources }.
 * Best-effort across the provider's links; merges what each source returned into ONE proposed
 * draft. Reports per-source status so the UI/tests can see what succeeded. NEVER writes.
 */
export async function buildEnrichmentDraft(provider, opts = {}) {
  const website = await fetchWebsiteSummary(provider?.website_url, opts);
  const place = await fetchGooglePlace(
    provider?.google_maps_url || provider?.name,
    opts,
  );

  const draft = {
    description: website?.description ?? null,
    services: website?.services ?? [],
    products: website?.products ?? [],
    address: place?.address ?? website?.address ?? null,
    phone: place?.phone ?? website?.phone ?? null,
    hours: place?.hours ?? null,
    // Weekly windows read from the website ([{ weekday 0=Mon, start, end }]) — the Hours editor's shape.
    weekly_hours: website?.hours ?? null,
    lat: place?.lat ?? null,
    lng: place?.lng ?? null,
    photos: place?.photos ?? [],
    // IG/FB are carried through (links-only; never scraped).
    instagram_url: provider?.instagram_url ?? null,
    facebook_url: provider?.facebook_url ?? null,
  };

  const sources = {
    website: website ? "ok" : provider?.website_url ? "failed" : "none",
    google_place: place ? "ok" : provider?.google_maps_url ? "failed" : "none",
  };

  return { draft, sources };
}
