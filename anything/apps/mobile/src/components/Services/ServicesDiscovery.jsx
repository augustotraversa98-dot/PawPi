import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
// The app-wide client (the one app/_layout provides): no hook, so this screen keeps rendering in
// isolation (tests, embeds) without a QueryClientProvider.
import { queryClient } from "@/utils/queryClient";
import { prefetchProviderProfile } from "@/hooks/useProviders";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  Platform,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import * as Location from "expo-location";
import { openAppSettings, requestLocationWithRationale } from "@/utils/permissionAlert";
import { useTranslation } from "react-i18next";
import { currentDateLocale } from "@/utils/localeDateTime";
import BottomSheet, {
  BottomSheetScrollView,
  BottomSheetFlatList,
} from "@gorhom/bottom-sheet";
import { useRefresh } from "@/hooks/useRefresh";
import {
  ArrowLeft,
  Store,
  MapPin,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Check,
  X,
  Navigation,
  Map as MapIcon,
  List as ListIcon,
  CalendarClock,
  Sparkles,
} from "lucide-react-native";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface } from "@/components/ui";
import MapLocationView from "@/components/Map/MapLocationView";
import { useServicesDiscover } from "@/hooks/useServicesDiscover";
import { useAvailableProviders } from "@/hooks/useAvailableProviders";
import { localDateStr, addLocalDays } from "@/utils/availabilityQuery";
import {
  parseSearchIntent,
  PRODUCT_SEARCH_PATH,
  PRODUCT_SEARCH_READY,
} from "@/utils/searchIntent";
import {
  SearchVoiceButton,
  SearchVoiceStatus,
  useSearchVoice,
} from "@/components/Services/SearchVoiceButton";
import { useIsWideScreen } from "@/hooks/useIsWideScreen";
import RatingBadge from "@/components/Providers/RatingBadge";
import ProviderListControls, {
  useProviderListFilter,
  PROVIDER_SORTS,
} from "@/components/Providers/ProviderListControls";
import { deriveOpenNow } from "@/utils/providerHours";
import { geocodeLocation } from "@/utils/geocoding";
import { useDebouncedValue } from "@/hooks/useSearch";
import {
  SERVICE_CATEGORIES,
  STORES_VETS_CATEGORIES,
  PLACE_CATEGORIES,
  PROVIDER_CATEGORY_KEYS,
  PLACE_CATEGORY_KEYS,
  resolveInitialCategory,
} from "@/constants/servicesCategories";
import KeyboardAvoidingAnimatedView from "@/components/KeyboardAvoidingAnimatedView";
import { trackFunnel } from "@/telemetry/track";
import { SheetModal } from "@/components/SheetModal";

// See the PR description for the filter/map overhaul overview (compact pickers, multi-select,
// location search, live viewport filtering, pin select-to-top).
// UNIFIED Services discovery (Services Hub P2 + P3, merged over providers + pet-friendly PLACES).
// Device-QA refinements: compact category pills, location-only Area picker, pin select-to-top, live viewport list.
// ONE search / filter / list / map over the unified /api/services/discover feed:
//   • mobile (narrow): full-screen map + a draggable bottom-sheet list + a list⇄map toggle,
//     with a SLIM filter bar (Category + Area buttons) pinned over the map;
//   • wide screens (web / iPad): a true side-by-side split (list left, map right);
//   • two-way pin↔card highlight.
//
// UX: category + area are picked from two COMPACT FILTER BUTTONS that open pickers (no more long
// scrolling chip rows). Categories are filtered CLIENT-side (multi-select union); the Area picker is
// a location search + near-me geo (no enumerated neighborhoods). search (q), the sorts (rating /
// reviews / nearest) and open-now stay CLIENT-side. open-now applies to
// PROVIDERS only — places have no hours, so they are always included. "Search near me" requests the
// device location and switches the sort to Nearest so results bias to nearby.
//
// This body backs BOTH the Services TAB LANDING (variant "landing" — a tab root, no back arrow) and
// the pushed /service/discover screen (variant "screen" — with a back arrow).
//
// MAP ENGINE: iOS uses Apple Maps (react-native-maps PROVIDER_DEFAULT — free, no key). Android has no
// Google Maps key and web maps aren't wired, so the map DEGRADES to a clean "coming soon" placeholder
// there (never a blank/gray map or a crash) and the narrow list⇄map toggle is hidden. See DiscoverMap.

// category key → its i18n label key (for the Category button label + the picker options).
const CATEGORY_LABEL_KEY = { all: "discover.cat.all" };
for (const c of SERVICE_CATEGORIES) CATEGORY_LABEL_KEY[c.key] = c.labelKey;
for (const c of PLACE_CATEGORIES) CATEGORY_LABEL_KEY[c.key] = c.labelKey;

// provider category key → backing capability, for CLIENT-side multi-select union filtering.
const CATEGORY_CAPABILITY = {};
for (const c of SERVICE_CATEGORIES) CATEGORY_CAPABILITY[c.key] = c.capability;

// Default hub scope (ticket D1): "Stores & Vets" shows the non-care service categories + all places.
// The Care hub (D2) reuses this component with `allowedCategories={CARE_CATEGORIES}` (no places). The
// label/capability maps above stay built from the FULL taxonomy — only the RENDERED chips + counts
// are scoped, so a stray selected key still filters correctly.
const STORES_VETS_ALLOWED = [...STORES_VETS_CATEGORIES, ...PLACE_CATEGORIES];
// Every hub's chips: where a typed or spoken search for a type this hub does not show is answered.
export const ALL_SEARCH_ALLOWED = [...SERVICE_CATEGORIES, ...PLACE_CATEGORIES];

// When the user searches a free-text LOCATION, bound results to this radius (km) around it so the
// list shows what's near that place (device/near-me geo stays unbounded).
const LOCATION_SEARCH_RADIUS_KM = 25;
// How long the first discover read waits for the device-location answer before loading unlocated.
const LOCATION_PATIENCE_MS = 3000;

// PERF (crash fix): the seeded directory can surface thousands of located items, and plotting every
// one as a native react-native-maps pin freezes/crashes the JS+UI thread (esp. on the New
// Architecture). Cap the number of pins actually drawn — the list stays complete (virtualized
// FlatList), only the map is bounded to the first N of the shown set (selected item is hoisted to
// the top of displayItems, so its pin is always within the cap; a card opened from the list keeps its
// place and may sit past the cap, so its pin may not be drawn).
const MAX_MAP_MARKERS = 60;

// Background of the map results sheet. Module scope: declared inline it was a new
// component on every keystroke of the search field above it.
const SERVER_SEARCH_DEBOUNCE_MS = 350;

// Base page + whole-directory name matches, without duplicates. Extra rows keep the server's own
// ordering rule: nearest first when distances exist, otherwise by name.
export function mergeDiscoverItems(base, extra) {
  const list = Array.isArray(base) ? base : [];
  if (!Array.isArray(extra) || extra.length === 0) return list;
  const seen = new Set(list.map((it) => `${it?.type}-${it?.id}`));
  const added = extra.filter((it) => !seen.has(`${it?.type}-${it?.id}`));
  if (added.length === 0) return list;
  return [...list, ...added].sort(
    (a, b) =>
      (a?.distance_km ?? Infinity) - (b?.distance_km ?? Infinity) ||
      String(a?.name ?? "").localeCompare(String(b?.name ?? "")),
  );
}

function SheetBackground({ style }) {
  return (
    <GlassSurface
      glassColor={MATERIALS.glassTintStrong}
      style={[
        style,
        {
          borderRadius: RADIUS.sheet,
          borderWidth: 1,
          borderColor: MATERIALS.glassBorder,
        },
      ]}
    />
  );
}

export function formatKm(km) {
  if (km == null) return null;
  const n = Number(km);
  if (!Number.isFinite(n)) return null;
  // Decimal separator of the APP language ("2,5 km" in Spanish, "2.5 km" in English).
  return n < 10
    ? new Intl.NumberFormat(currentDateLocale(), {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(n)
    : String(Math.round(n));
}

// Coords come back as numeric — porsager surfaces them as strings, so coerce and validate before
// mapping. An item without a location has null lat/lng.
function hasCoords(it) {
  const lat = Number(it?.lat);
  const lng = Number(it?.lng);
  return (
    it?.lat != null &&
    it?.lng != null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

// Is an item inside the map's visible region? region is react-native-maps' { latitude, longitude,
// latitudeDelta, longitudeDelta } (center + full span). Used by the LIVE viewport filter to narrow the
// list to what's on screen as the map pans. Coord-less items are never "in" a viewport.
function inRegion(it, region) {
  if (!region) return true;
  const lat = Number(it?.lat);
  const lng = Number(it?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    Math.abs(lat - region.latitude) <= region.latitudeDelta / 2 &&
    Math.abs(lng - region.longitude) <= region.longitudeDelta / 2
  );
}

// Only iOS has a working, keyless map engine today (Apple Maps). Android has no Google Maps key and
// web maps aren't wired → placeholder. A function (not a module const) so the platform is read at
// render time.
const isMapEngineOk = () => Platform.OS === "ios";

// Provider routing bridge (UNCHANGED from the provider-only pane). The storefront (/service/provider)
// serves bookable + shop providers and WINS for any provider that has one (incl. mixed providers).
const STOREFRONT_CAPS = [
  "vet",
  "telehealth",
  "groomer",
  "walker",
  "sitter",
  "daycare",
  "trainer",
  "shop",
  "pharmacy",
];
// Types the storefront can't serve yet open their existing legacy screen instead of dead-ending.
const LEGACY_BRIDGE = {
  adoption: "/service/adoption",
  insurance: "/service/insurance",
  transport: "/service/transport",
};

export default function ServicesDiscovery({
  variant = "screen",
  initialCategory,
  showHeader = true,
  allowedCategories = STORES_VETS_ALLOWED,
  initialQuery,
}) {
  const insets = useSafeAreaInsets();
  const router = useGuardedRouter();
  const { t } = useTranslation();
  const { height: winHeight } = useWindowDimensions();
  const isWide = useIsWideScreen();
  const isLanding = variant === "landing";

  // Anonymous funnel: services / discover_view (the discovery UI is on screen).
  useEffect(() => {
    trackFunnel("services", "discover_view");
  }, []);

  // The category chips this hub renders (ticket D1/D2): Stores & Vets by default, Care in D2. Split
  // into the service group + the place group, with a Set of allowed keys for deep-link scoping.
  const allowedServiceCats = allowedCategories.filter((c) => PROVIDER_CATEGORY_KEYS.has(c.key));
  const allowedPlaceCats = allowedCategories.filter((c) => PLACE_CATEGORY_KEYS.has(c.key));
  const allowedKeys = new Set(allowedCategories.map((c) => c.key));

  // Multi-select categories: an array of taxonomy keys ([] = "All" = everything). Seeded from a
  // ?category deep link (a single resolved key) when present — a deep-link to a category NOT on this
  // hub (e.g. a care key on Stores & Vets) falls back to "All" gracefully.
  const [selectedCats, setSelectedCats] = useState(() => {
    const init = resolveInitialCategory(initialCategory, allowedKeys);
    return init === "all" ? [] : [init];
  });
  const [nearMe, setNearMe] = useState(false);
  // Free-text location search (Area picker). `locationLabel` (short name, e.g. "Pilar") also flags
  // that the active geo came from a searched location → radius-bound + recenter the map.
  const [locationLabel, setLocationLabel] = useState(null);
  const [locationQuery, setLocationQuery] = useState("");
  const [geocoding, setGeocoding] = useState(false);
  const [locationNotFound, setLocationNotFound] = useState(false);
  const [openNow, setOpenNow] = useState(false);
  // "Free on…": only businesses with an OPEN appointment slot on a day ({ date, to, part }), from
  // GET /api/services/available. null = off (the normal directory list).
  const [freeOn, setFreeOn] = useState(null);
  const [freeOnPickerOpen, setFreeOnPickerOpen] = useState(false);
  const [coord, setCoord] = useState(null);
  // The device's own fix, kept apart from a searched place's coordinates so that leaving a searched
  // area goes back to device distances (QA night N-27: after Clear filters, distances stayed measured
  // from the searched place, e.g. "10553 km" after a search that resolved abroad).
  const deviceCoordRef = useRef(null);
  const [denied, setDenied] = useState(false);
  // Permission granted but no fix came (location switched off, GPS timeout). Not the same as denied:
  // "allow location / Open settings" would point at a permission the user already gave.
  const [locationUnavailable, setLocationUnavailable] = useState(false);
  // true once the one-time device-location attempt has produced an answer (coords, denied/failed) or
  // run out of patience. The discover read waits for it so it fires ONCE with the final lat/lng
  // instead of an unlocated request that is replaced a moment later by a located one.
  const [locationSettled, setLocationSettled] = useState(false);
  const [mode, setMode] = useState("list"); // narrow-screen toggle: "list" | "map" (list default)
  const [selectedId, setSelectedId] = useState(null);
  // Only a tapped map PIN lifts its card to the top of the list (so the card is visible in the sheet).
  // Opening a card from the list never reorders it: coming back, the list is in the same order and
  // at the same scroll position, with that card highlighted where it was.
  const [hoistedId, setHoistedId] = useState(null);
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const [areaPickerOpen, setAreaPickerOpen] = useState(false);
  // LIVE viewport: the current map region narrows the list + pins to what's on screen (map/split only).
  // Updated on every settled pan/zoom, DEBOUNCED so rapid gestures don't thrash the list.
  const [viewportRegion, setViewportRegion] = useState(null);
  const regionDebounceRef = useRef(null);
  // The two picker groups are collapsible so the list stays short (both open by default).
  const [servicesExpanded, setServicesExpanded] = useState(true);
  const [placesExpanded, setPlacesExpanded] = useState(true);
  const sheetRef = useRef(null);
  const snapPoints = useMemo(() => ["25%", "55%", "90%"], []);

  // Ask for location once. Denied → the list still works; distance/Nearest turn off.
  useEffect(() => {
    let active = true;
    // Never hold the list hostage to a slow GPS fix / an unanswered permission prompt: after this
    // long, load the unlocated list (a located one still follows if the fix arrives later).
    const patience = setTimeout(() => {
      if (active) setLocationSettled(true);
    }, LOCATION_PATIENCE_MS);
    (async () => {
      try {
        // auto: asked as Stores opens, so after one "Not now" it stays quiet; "Search near me" still asks.
        const status = await requestLocationWithRationale(Location, t, { auto: true });
        if (status !== "granted") {
          if (active) {
            setDenied(true);
            setLocationSettled(true);
          }
          return;
        }
        let pos = null;
        try {
          pos = await Location.getCurrentPositionAsync({});
        } catch {
          // Granted, but no fix (location off / timeout): load the unlocated list, no banner.
          // QA night 2026-12-05 N-25: this used to show "Allow location… Open settings".
        }
        const la = pos?.coords?.latitude;
        const ln = pos?.coords?.longitude;
        if (active && Number.isFinite(la) && Number.isFinite(ln)) {
          deviceCoordRef.current = { lat: la, lng: ln };
          setCoord(deviceCoordRef.current);
        }
        if (active) setLocationSettled(true);
      } catch {
        if (active) {
          setDenied(true);
          setLocationSettled(true);
        }
      }
    })();
    return () => {
      active = false;
      clearTimeout(patience);
    };
  }, []);

  // Categories are MULTI-SELECT and filtered CLIENT-side (see categoryFiltered), so we fetch the BASE
  // set (category 'all' = both sources) once and let the union filter drive the list AND the map pins
  // instantly. lat/lng attach distance_km + nearest ordering.
  const geoParams = {
    ...(coord ? { lat: coord.lat, lng: coord.lng } : {}),
    // A searched location bounds results to its radius; device/near-me geo stays unbounded.
    ...(locationLabel && coord ? { radius: LOCATION_SEARCH_RADIUS_KM } : {}),
  };
  const {
    data: items,
    isLoading: discoverLoading,
    isError,
    refetch,
  } = useServicesDiscover({ enabled: locationSettled, ...geoParams });

  // The base read is ONE page (≤200 per source, name order without location), so a typed name past
  // that page could never be found (QA night N-30: "Northside…" / anything after "Ar…" in a 3,600-row
  // directory). The typed text (debounced, ≥2 chars, synced below from the search box) also asks
  // the server, which matches names across the WHOLE directory; its rows join the base page.
  const [serverQ, setServerQ] = useState("");
  const { data: searchItems } = useServicesDiscover({
    enabled: locationSettled && serverQ.length >= 2,
    q: serverQ,
    ...geoParams,
  });

  // "Free on…" read: providers with an open slot that day, narrowed server-side to the selected
  // SERVICE categories (places take no bookings). Replaces the directory list while it is on.
  const selectedProviderCats = selectedCats.filter((k) => PROVIDER_CATEGORY_KEYS.has(k));
  const {
    data: freeItems,
    isLoading: freeLoading,
    isError: freeError,
    refetch: freeRefetch,
  } = useAvailableProviders({
    enabled: locationSettled && freeOn != null,
    date: freeOn?.date,
    to: freeOn?.to,
    part: freeOn?.part,
    time: freeOn?.time,
    categories: selectedProviderCats,
    area: locationLabel,
    via: freeOn?.via ?? "tap",
    ...geoParams,
  });

  // While we wait for the location answer the query is idle (isLoading false, no data) — that must
  // read as "loading", never as an empty list.
  const isLoading = (freeOn ? freeLoading : discoverLoading) || !locationSettled;
  const loadError = freeOn ? freeError : isError;
  const reload = freeOn ? freeRefetch : refetch;

  const raw = useMemo(
    () =>
      freeOn
        ? freeItems ?? []
        : mergeDiscoverItems(items, serverQ.length >= 2 ? searchItems : null),
    [freeOn, freeItems, items, searchItems, serverQ],
  );

  // Multi-select UNION: no selection = All = everything; otherwise a PROVIDER matches when any of its
  // capabilities is in a selected provider-category, and a PLACE matches when its category is a
  // selected place-category.
  const categoryFiltered = useMemo(() => {
    if (selectedCats.length === 0) return raw;
    const caps = new Set();
    const placeCats = new Set();
    for (const key of selectedCats) {
      if (PROVIDER_CATEGORY_KEYS.has(key)) caps.add(CATEGORY_CAPABILITY[key]);
      else if (PLACE_CATEGORY_KEYS.has(key)) placeCats.add(key);
    }
    return raw.filter((it) => {
      if (it.type === "place") return placeCats.has(it.category);
      const c = Array.isArray(it.capabilities) ? it.capabilities : [];
      return c.some((x) => caps.has(x));
    });
  }, [raw, selectedCats]);

  // open-now (client-side) hides only providers PROVEN closed; places (no hours) always stay.
  const preFiltered = useMemo(() => {
    if (!openNow) return categoryFiltered;
    return categoryFiltered.filter(
      (it) => it.type === "place" || deriveOpenNow(it?.hours_json) !== false,
    );
  }, [categoryFiltered, openNow]);

  // Broaden search to the SERVICE TYPE / PLACE CATEGORY too: append each provider capability slug +
  // its localized label, or the place category slug + its label, so typing "vet"/"veterinaria" or
  // "cafe"/"café" matches even when the name doesn't contain the word.
  const extraText = useCallback(
    (it) => {
      if (it.type === "place") {
        return [
          it.category,
          it.category ? t(`discover.placeCat.${it.category}`, { defaultValue: it.category }) : null,
        ].filter(Boolean);
      }
      const caps = Array.isArray(it.capabilities) ? it.capabilities : [];
      return [...caps, ...caps.map((c) => t(`discover.cap.${c}`))];
    },
    [t],
  );

  const { query, setQuery, sort, setSort, filtered } = useProviderListFilter(
    preFiltered,
    { extraText },
  );
  const debouncedQuery = useDebouncedValue(query.trim(), SERVER_SEARCH_DEBOUNCE_MS);
  useEffect(() => {
    setServerQ(debouncedQuery.length >= 2 ? debouncedQuery : "");
  }, [debouncedQuery]);

  const sorts = useMemo(
    () =>
      coord
        ? [...PROVIDER_SORTS, { key: "nearest", labelKey: "discover.sortNearest" }]
        : PROVIDER_SORTS,
    [coord],
  );

  const mapEngineOk = isMapEngineOk();
  const showToggle = !isWide && mapEngineOk;
  const layout = isWide ? "split" : mode === "map" && mapEngineOk ? "map" : "list";
  // Viewport filtering only bites when the map is actually on screen (map mode / wide split); list-only
  // mode always shows the full filtered set.
  const mapVisible = layout === "split" || layout === "map";

  // What the list + map actually show: the filtered set, LIVE-narrowed to the current map viewport
  // while the map is visible (both list AND pins follow the viewport), then the selected item (if any)
  // hoisted to the TOP so a tapped pin surfaces its card first (a card opened from the list is never
  // moved). No viewport → full filtered set.
  const displayItems = useMemo(() => {
    const base =
      mapVisible && viewportRegion
        ? filtered.filter((it) => inRegion(it, viewportRegion))
        : filtered;
    if (!hoistedId) return base;
    const idx = base.findIndex((it) => it.id === hoistedId);
    if (idx <= 0) return base;
    const copy = base.slice();
    const [sel] = copy.splice(idx, 1);
    copy.unshift(sel);
    return copy;
  }, [filtered, viewportRegion, mapVisible, hoistedId]);

  // Map data: only the shown items that actually have a location (providers OR places).
  const withCoords = useMemo(() => displayItems.filter(hasCoords), [displayItems]);
  // PERF: bound the pins actually plotted (see MAX_MAP_MARKERS). displayItems already hoists the
  // selected item to the top, so a tapped/selected pin is always inside this slice.
  const mapItems = useMemo(
    () => withCoords.slice(0, MAX_MAP_MARKERS),
    [withCoords],
  );
  const markers = useMemo(
    () =>
      mapItems.map((it) => ({
        lat: Number(it.lat),
        lng: Number(it.lng),
        id: it.id,
        title: it.name,
      })),
    [mapItems],
  );
  const selectedIndex = useMemo(
    () => mapItems.findIndex((it) => it.id === selectedId),
    [withCoords, selectedId],
  );

  const hasItems = raw.length > 0;

  // ── filter selection ──────────────────────────────────────────────────────
  // Toggle one category on/off (multi-select). The picker STAYS OPEN so several can be picked.
  const toggleCategory = (key) => {
    setSelectedCats((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
    setSelectedId(null);
    setHoistedId(null);
  };
  // Reset categories to "All" (the quick-clear ✕ + the picker's "All" row).
  const clearCategories = () => {
    setSelectedCats([]);
    setSelectedId(null);
    setHoistedId(null);
  };

  const onSelectAllAreas = () => {
    setLocationUnavailable(false);
    setCoord(deviceCoordRef.current);
    setNearMe(false);
    setLocationLabel(null);
    setLocationNotFound(false);
    setAreaPickerOpen(false);
  };

  // "Search near me": request the device location, then bias results to nearby by attaching the
  // device lat/lng (existing geo path) and switching the sort to Nearest.
  const onSelectNearMe = async () => {
    setAreaPickerOpen(false);
    try {
      const status = await requestLocationWithRationale(Location, t);
      if (status !== "granted") {
        setDenied(true);
        return;
      }
      setDenied(false);
      let pos = null;
      try {
        pos = await Location.getCurrentPositionAsync({});
      } catch {
        pos = null;
      }
      const la = pos?.coords?.latitude;
      const ln = pos?.coords?.longitude;
      if (!Number.isFinite(la) || !Number.isFinite(ln)) {
        setLocationUnavailable(true);
        return;
      }
      setLocationUnavailable(false);
      deviceCoordRef.current = { lat: la, lng: ln };
      setCoord(deviceCoordRef.current);
      setNearMe(true);
      setLocationLabel(null);
      setLocationNotFound(false);
      setSort("nearest");
    } catch {
      setDenied(true);
    }
  };

  // "Search a location": geocode the typed text via Nominatim (never fabricates coordinates). On a
  // hit, set the discovery geo to that point (radius-bounded + Nearest sort) and recenter the map;
  // on a miss, keep the picker open and show a "location not found" message.
  const onSubmitLocation = async () => {
    const q = locationQuery.trim();
    if (!q || geocoding) return;
    setGeocoding(true);
    setLocationNotFound(false);
    const result = await geocodeLocation(q);
    setGeocoding(false);
    if (!result) {
      setLocationNotFound(true);
      return;
    }
    setCoord({ lat: result.lat, lng: result.lng });
    setLocationLabel(result.label);
    setNearMe(false);
    setSort("nearest");
    setLocationQuery("");
    setAreaPickerOpen(false);
  };

  // Category button: "All" (none), the single category's label (one), or "N selected" (many).
  const categoryActive = selectedCats.length > 0;
  const categoryLabel =
    selectedCats.length === 0
      ? t("discover.cat.all")
      : selectedCats.length === 1
        ? t(CATEGORY_LABEL_KEY[selectedCats[0]])
        : t("discover.nSelected", { count: selectedCats.length });
  const servicesSelectedCount = allowedServiceCats.filter((c) =>
    selectedCats.includes(c.key),
  ).length;
  const placesSelectedCount = allowedPlaceCats.filter((c) =>
    selectedCats.includes(c.key),
  ).length;

  const areaActive = nearMe || locationLabel != null;
  const areaLabel =
    locationLabel != null
      ? locationLabel
      : nearMe
        ? t("discover.searchNearMe")
        : t("discover.allAreas");

  const openItem = (it) => {
    setSelectedId(it.id); // selecting a card highlights its pin
    if (it.type === "place") {
      router.push({ pathname: "/service/place", params: { id: it.id } });
      return;
    }
    // Provider bridge (unchanged). Storefront serves bookable + shop providers and wins for mixed
    // providers; only a provider with NONE of those uses the interim legacy bridge.
    const caps = Array.isArray(it.capabilities) ? it.capabilities : [];
    if (!caps.some((c) => STOREFRONT_CAPS.includes(c))) {
      const bridgeCap = caps.find((c) => LEGACY_BRIDGE[c]);
      if (bridgeCap) {
        router.push(
          bridgeCap === "adoption"
            ? { pathname: LEGACY_BRIDGE.adoption, params: { providerId: it.id } }
            : { pathname: LEGACY_BRIDGE[bridgeCap] },
        );
        return;
      }
    }
    // Start the page's one request now, while the screen animates in.
    prefetchProviderProfile?.(queryClient, it.slug);
    router.push({ pathname: "/service/provider", params: { slug: it.slug } });
  };

  // Tapping a pin: raise the sheet, highlight the pin's card, and (via displayItems) hoist that item
  // to the TOP of the list so it's the first card. Drill-in still happens by tapping the list card.
  const onMarkerPress = (_i, point) => {
    setSelectedId(point.id);
    setHoistedId(point.id);
    sheetRef.current?.snapToIndex?.(1); // bring the sheet up so the card is visible
  };

  // Map pan/zoom settled: LIVE-narrow the list + pins to what's on screen. React only to USER gestures
  // (ignore the initial/programmatic region set), DEBOUNCED ~400ms so a fast drag settles once.
  const onMapRegionChange = (region, details) => {
    if (!details?.isGesture) return;
    if (regionDebounceRef.current) clearTimeout(regionDebounceRef.current);
    regionDebounceRef.current = setTimeout(() => setViewportRegion(region), 400);
  };
  // Drop the pending debounce on unmount so a late timer can't set state on a gone component.
  useEffect(
    () => () => {
      if (regionDebounceRef.current) clearTimeout(regionDebounceRef.current);
    },
    [],
  );

  // ── "Free on…" + typed availability questions ─────────────────────────────
  // What the typed text asks for, when it reads as "vets free next Saturday near me" (EN/ES). null for
  // an ordinary name search, which keeps working exactly as before.
  // Spoken searches (the mic in the search bar) land here too, as text: utils/searchIntent.js reads
  // availability ("walker free Monday 9am"), product ("shop that sells collars") and business-type
  // ("vets near me") asks alike.
  const typedIntent = useMemo(() => parseSearchIntent(query), [query]);

  const goNear = () => {
    if (deviceCoordRef.current && !locationLabel) setSort("nearest");
    else if (!deviceCoordRef.current) onSelectNearMe();
  };

  // via: how the search was made ("voice" from the mic, otherwise typed), for the anonymous behaviour counts only.
  const applyIntent = (intent, text = query, via = "text") => {
    if (!intent) return;
    // A type this hub doesn't show (a walker asked for on Stores & Vets): answer it on the full
    // Services search, which runs the same text again.
    if (intent.kind !== "product" && intent.category && !allowedKeys.has(intent.category)) {
      setQuery("");
      router.push({ pathname: "/service/discover", params: { q: text, all: "1" } });
      return;
    }
    trackFunnel("services", `smart_search_${intent.kind}`);
    if (intent.kind === "product") {
      setQuery("");
      if (PRODUCT_SEARCH_READY) {
        router.push({ pathname: PRODUCT_SEARCH_PATH, params: { q: intent.query } });
        return;
      }
      // Products search not in this build yet: show the shops, nearest first when asked.
      if (allowedKeys.has("shop")) setSelectedCats(["shop"]);
      setSelectedId(null);
      setHoistedId(null);
      if (intent.product?.nearMe) goNear();
      return;
    }
    if (intent.kind === "business") {
      if (intent.category) setSelectedCats([intent.category]);
      setOpenNow(intent.openNow);
      setQuery(intent.terms || "");
      setSelectedId(null);
      setHoistedId(null);
      if (intent.nearMe) goNear();
      return;
    }
    setFreeOn({ date: intent.date, to: intent.to, part: intent.part, time: intent.time ?? null, via });
    if (intent.category) setSelectedCats([intent.category]);
    setQuery("");
    setSelectedId(null);
    setHoistedId(null);
    if (intent.nearMe) goNear();
  };

  // What the mic heard: shown in the box, then searched straight away (no second tap).
  const onSpokenSearch = (text) => {
    setQuery(text);
    applyIntent(parseSearchIntent(text), text, "voice");
  };

  const searchVoice = useSearchVoice({ onText: (text) => onSpokenSearch(text) });

  // /service/discover?q=… (sent here by another hub, or by a link): run that search once.
  const initialQueryRan = useRef(false);
  useEffect(() => {
    if (initialQueryRan.current || !initialQuery || !locationSettled) return;
    initialQueryRan.current = true;
    const intent = parseSearchIntent(initialQuery);
    if (intent) applyIntent(intent, initialQuery);
    else setQuery(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery, locationSettled]);

  const freeDays = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 7 }, (_, i) => localDateStr(addLocalDays(now, i)));
    // Recomputed when the picker opens so a screen left open overnight starts from the new today.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freeOnPickerOpen]);

  const dayLabel = (dateStr) => {
    const [y, m, d] = dateStr.split("-").map(Number);
    const date = new Date(y, m - 1, d, 12);
    if (dateStr === freeDays[0]) return t("discover.freeToday");
    if (dateStr === freeDays[1]) return t("discover.freeTomorrow");
    return date.toLocaleDateString(currentDateLocale(), { weekday: "short", day: "numeric", month: "short" });
  };
  const freeOnLabel = freeOn
    ? [
        freeOn.to ? `${dayLabel(freeOn.date)} – ${dayLabel(freeOn.to)}` : dayLabel(freeOn.date),
        freeOn.time ? t("discover.atTime", { time: freeOn.time }) : null,
        !freeOn.time && freeOn.part && freeOn.part !== "any" ? t(`discover.part.${freeOn.part}`) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : t("discover.freeOn");

  const intentSummary = summarizeIntent(typedIntent, { t, dayLabel });

  const clearFilters = () => {
    setFreeOn(null);
    setLocationUnavailable(false);
    setCoord(deviceCoordRef.current);
    setSelectedCats([]);
    setNearMe(false);
    setLocationLabel(null);
    setLocationNotFound(false);
    setOpenNow(false);
    setQuery("");
    setSort("relevance");
    setViewportRegion(null);
  };

  // ─────────────────────────── shared render pieces ───────────────────────────
  const deniedBanner = denied ? (
    <Card
      testID="discover-denied-banner"
      level="none"
      borderColor={COLORS.peach}
      style={{
        padding: SPACING.md,
        marginBottom: SPACING.md,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING.sm,
      }}
    >
      <MapPin size={16} color={COLORS.mutedBrown} />
      <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, flex: 1, fontWeight: "500" }]}>
        {t("places.locationDenied")}
      </Text>
      {/* Android: after two refusals the system dialog never returns, so Settings is the only way back. */}
      <TouchableOpacity
        testID="discover-denied-open-settings"
        accessibilityRole="button"
        onPress={openAppSettings}
        hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
      >
        <Text style={[TYPE.footnote, { color: COLORS.coral, fontWeight: "700" }]}>{t("common.openSettings")}</Text>
      </TouchableOpacity>
    </Card>
  ) : locationUnavailable ? (
    <Card
      testID="discover-location-unavailable"
      level="none"
      borderColor={COLORS.peach}
      style={{
        padding: SPACING.md,
        marginBottom: SPACING.md,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING.sm,
      }}
    >
      <MapPin size={16} color={COLORS.mutedBrown} />
      <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, flex: 1, fontWeight: "500" }]}>
        {t("places.locationUnavailable")}
      </Text>
    </Card>
  ) : null;

  const toggle = showToggle ? (
    <View
      testID="discover-view-toggle"
      style={{
        flexDirection: "row",
        alignSelf: "flex-start",
        borderRadius: RADIUS.chip,
        borderWidth: 1,
        borderColor: COLORS.peach,
        overflow: "hidden",
        marginBottom: SPACING.sm,
      }}
    >
      {[
        { key: "list", label: t("discover.viewList"), Icon: ListIcon },
        { key: "map", label: t("discover.viewMap"), Icon: MapIcon },
      ].map(({ key, label, Icon }) => {
        const active = mode === key;
        return (
          <PressableScale
            key={key}
            testID={`discover-view-${key}`}
            onPress={() => setMode(key)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: SPACING.md,
              paddingVertical: SPACING.sm,
              backgroundColor: active ? COLORS.coral : COLORS.card,
            }}
          >
            <Icon size={15} color={active ? "#fff" : COLORS.mutedBrown} />
            <Text
              style={[
                TYPE.footnote,
                { flexShrink: 1, fontWeight: "700", color: active ? "#fff" : COLORS.mutedBrown },
              ]}
            >
              {label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  ) : null;

  // Slim filter bar: two compact buttons (Category + Area) that open pickers. Highlighted coral when
  // a non-default value is selected. Shown in BOTH list and map views.
  const filterBar = (
    <View
      style={{
        flexDirection: "row",
        gap: SPACING.sm,
        marginBottom: SPACING.md,
      }}
    >
      <FilterButton
        testID="discover-filter-category"
        label={categoryLabel}
        active={categoryActive}
        accessibilityLabel={`${t("discover.filterCategory")}: ${categoryLabel}`}
        onPress={() => setCatPickerOpen(true)}
        onClear={clearCategories}
        clearLabel={t("discover.clear")}
      />
      <FilterButton
        testID="discover-filter-area"
        label={areaLabel}
        active={areaActive}
        accessibilityLabel={`${t("discover.byArea")}: ${areaLabel}`}
        onPress={() => setAreaPickerOpen(true)}
      />
    </View>
  );

  const searchAndSort = (
    <>
      <ProviderListControls
        query={query}
        setQuery={setQuery}
        sort={sort}
        setSort={setSort}
        sorts={sorts}
        placeholder={t("discover.searchUnifiedPlaceholder")}
        // Map layout: the search field heads a bottom sheet that can rest low enough
        // to be under the keyboard, so open the sheet fully while typing.
        onSearchFocus={() => sheetRef.current?.snapToIndex?.(snapPoints.length - 1)}
        onSubmitSearch={() => applyIntent(typedIntent)}
        accessory={<SearchVoiceButton search={searchVoice} />}
      />
      <SearchVoiceStatus search={searchVoice} />
      {typedIntent ? (
        <PressableScale
          testID="discover-smart-search"
          onPress={() => applyIntent(typedIntent)}
          accessibilityRole="button"
          accessibilityLabel={t(SMART_SEARCH_KEY[typedIntent.kind], { summary: intentSummary })}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            marginTop: -SPACING.xs,
            marginBottom: SPACING.md,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
            borderRadius: RADIUS.control,
            borderWidth: 1,
            borderColor: COLORS.coral,
            backgroundColor: COLORS.coral + "12",
          }}
        >
          <Sparkles size={16} color={COLORS.coral} />
          <Text style={[TYPE.footnote, { flex: 1, color: COLORS.warmBrown, fontWeight: "700" }]}>
            {t(SMART_SEARCH_KEY[typedIntent.kind], { summary: intentSummary })}
          </Text>
        </PressableScale>
      ) : null}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: SPACING.sm,
          marginBottom: SPACING.md + 2,
        }}
      >
        <PressableScale
          testID="discover-freeon"
          onPress={() => setFreeOnPickerOpen(true)}
          accessibilityRole="button"
          accessibilityState={{ selected: freeOn != null }}
          accessibilityLabel={`${t("discover.freeOn")}: ${freeOnLabel}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.xs + 2,
            borderRadius: RADIUS.chip,
            borderWidth: 1,
            borderColor: freeOn ? COLORS.coral : COLORS.peach,
            backgroundColor: freeOn ? COLORS.coral + "18" : COLORS.card,
          }}
        >
          <CalendarClock size={14} color={freeOn ? COLORS.coral : COLORS.mutedBrown} />
          <Text
            style={[
              TYPE.footnote,
              { fontWeight: "700", color: freeOn ? COLORS.coral : COLORS.mutedBrown },
            ]}
          >
            {freeOnLabel}
          </Text>
        </PressableScale>
        {freeOn ? (
          <TouchableOpacity
            testID="discover-freeon-clear"
            onPress={() => setFreeOn(null)}
            accessibilityRole="button"
            accessibilityLabel={t("discover.freeOnClear")}
            hitSlop={8}
            style={{ justifyContent: "center", paddingHorizontal: 2 }}
          >
            <X size={16} color={COLORS.coral} />
          </TouchableOpacity>
        ) : null}
        <PressableScale
          testID="discover-opennow"
          onPress={() => setOpenNow((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ selected: openNow }}
          style={{
            alignSelf: "flex-start",
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.xs + 2,
            borderRadius: RADIUS.chip,
            borderWidth: 1,
            borderColor: openNow ? COLORS.coral : COLORS.peach,
            backgroundColor: openNow ? COLORS.coral + "18" : COLORS.card,
          }}
        >
          <Text
            style={[
              TYPE.footnote,
              { fontWeight: "700", color: openNow ? COLORS.coral : COLORS.mutedBrown },
            ]}
          >
            {t("discover.openNow")}
          </Text>
        </PressableScale>
      </View>
    </>
  );

  // PERF (crash fix): the results list is VIRTUALIZED. The seeded directory can return thousands of
  // items, and rendering them all with .map() inside a ScrollView froze/crashed the JS thread (tab
  // switches + search stopped responding). A FlatList renders only what's on screen. The header
  // content (filters/search) is passed as an ELEMENT to ListHeaderComponent — never an inline
  // function component — so the search TextInput reconciles in place and keeps focus while typing.
  const { refreshing, onRefresh } = useRefresh(reload);

  const keyExtractor = useCallback((it) => `${it.type}-${it.id}`, []);
  const renderResult = useCallback(
    ({ item }) => (
      <ResultCard
        item={item}
        t={t}
        multiDay={Boolean(freeOn?.to)}
        selected={item.id === selectedId}
        onPress={() => openItem(item)}
      />
    ),
    [t, selectedId, openItem],
  );
  // Shared virtualization tuning. removeClippedSubviews is left OFF: on the New Architecture it has
  // caused blank/disappearing rows, and windowSize already bounds mounted rows.
  const listPerf = {
    keyExtractor,
    renderItem: renderResult,
    initialNumToRender: 8,
    maxToRenderPerBatch: 8,
    windowSize: 7,
    removeClippedSubviews: false,
    keyboardShouldPersistTaps: "handled",
    keyboardDismissMode: "on-drag",
  };
  const noResultsNode = (
    <EmptyState
      testID="discover-no-results"
      title={freeOn ? t("discover.noFreeTitle") : t("discover.noResultsTitle")}
      body={freeOn ? t("discover.noFreeBody") : t("discover.noResultsBody")}
      action={
        <PressableScale
          testID="discover-clear-filters"
          onPress={clearFilters}
          accessibilityRole="button"
          style={{
            marginTop: SPACING.md,
            paddingHorizontal: SPACING.lg,
            paddingVertical: SPACING.sm + 2,
            borderRadius: RADIUS.chip,
            backgroundColor: COLORS.coral,
          }}
        >
          <Text style={[TYPE.subhead, { color: "#fff", fontWeight: "800" }]}>
            {t("discover.clearFilters")}
          </Text>
        </PressableScale>
      }
    />
  );

  // Subtle "how many are on the map" note (never fabricate a pin).
  const offMapNote =
    displayItems.length > 0 && withCoords.length < displayItems.length ? (
      <Text
        testID="discover-offmap-note"
        style={[
          TYPE.caption,
          { color: COLORS.mutedBrown, fontWeight: "600", marginBottom: SPACING.sm },
        ]}
      >
        {withCoords.length === 0
          ? t("discover.noneOnMap")
          : t("discover.shownOnMap", { count: withCoords.length, total: displayItems.length })}
      </Text>
    ) : null;

  const mapNode = (
    <DiscoverMap
      markers={markers}
      selectedIndex={selectedIndex}
      onMarkerPress={onMarkerPress}
      onRegionChange={onMapRegionChange}
      height={winHeight}
      t={t}
      center={locationLabel && coord ? coord : null}
    />
  );

  // ───────────────────────────────── body ─────────────────────────────────
  let body;
  if (isLoading) {
    body = (
      <View testID="discover-loading" style={{ paddingVertical: 48, alignItems: "center" }}>
        <ActivityIndicator color={COLORS.coral} />
      </View>
    );
  } else if (loadError) {
    body = <ErrorState onRetry={reload} t={t} />;
  } else if (!hasItems && !locationLabel && !freeOn) {
    // The whole directory is empty. A searched area with no results is NOT this: it falls through to
    // the list, which keeps the filter bar and shows "No matches" + Clear filters (QA night N-24:
    // an empty area used to replace everything, leaving no way to change the area back).
    body = (
      <EmptyState
        testID="discover-empty"
        title={t("discover.emptyTitle")}
        body={t("discover.emptyBody")}
      />
    );
  } else if (layout === "split") {
    // Wide: list left, map right.
    body = (
      <View testID="discover-split" style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1, borderRightWidth: 1, borderColor: MATERIALS.glassBorder }}>
          <FlatList
            data={displayItems}
            // Liquid Glass: clear the translucent iOS 26 tab bar natively.
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: SPACING.lg, paddingBottom: SPACING.xxl }}
            ListHeaderComponent={
              <>
                {deniedBanner}
                {filterBar}
                {searchAndSort}
                {offMapNote}
              </>
            }
            ListEmptyComponent={noResultsNode}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={COLORS.coral}
                colors={[COLORS.coral]}
              />
            }
            {...listPerf}
          />
        </View>
        <View style={{ flex: 1 }}>{mapNode}</View>
      </View>
    );
  } else if (layout === "map") {
    // Narrow iOS map mode: full-screen map + a SLIM pinned overlay + draggable sheet list. The
    // overlay is just the toggle + filter bar + off-map note, so it covers only a thin top strip.
    body = (
      <View style={{ flex: 1 }}>
        {mapNode}
        <View
          testID="discover-map-overlay"
          pointerEvents="box-none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            paddingTop: SPACING.sm,
            paddingHorizontal: SPACING.lg,
          }}
        >
          {toggle}
          {filterBar}
          {offMapNote}
        </View>
        <BottomSheet
          ref={sheetRef}
          index={0}
          snapPoints={snapPoints}
          // Liquid Glass: the sheet floats over the map, so its background is the
          // glass material (real Liquid Glass on iOS 26, blur fallback elsewhere,
          // solid under Reduce Transparency — all handled by GlassSurface), with a
          // warm branded grabber. Matches the iOS 26 sheet look.
          handleIndicatorStyle={{ backgroundColor: MATERIALS.hairline, width: 40 }}
          backgroundComponent={SheetBackground}
        >
          <BottomSheetFlatList
            data={displayItems}
            contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 60 }}
            ListHeaderComponent={searchAndSort}
            ListEmptyComponent={noResultsNode}
            {...listPerf}
          />
        </BottomSheet>
      </View>
    );
  } else {
    // Narrow list mode (default; also the only mode on Android / web-narrow).
    body = (
      <FlatList
        testID="discover-list"
        data={displayItems}
        // Liquid Glass: clear the translucent iOS 26 tab bar natively.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: SPACING.lg, paddingBottom: SPACING.xxl }}
        ListHeaderComponent={
          <>
            {deniedBanner}
            {toggle}
            {filterBar}
            {searchAndSort}
          </>
        }
        ListEmptyComponent={noResultsNode}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.coral}
            colors={[COLORS.coral]}
          />
        }
        {...listPerf}
      />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {showHeader ? (
        <GlassSurface
          intensity={BLUR.thick}
          style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
          contentStyle={{
            paddingTop: insets.top,
            paddingHorizontal: SPACING.xl,
            paddingBottom: SPACING.md + 2,
            flexDirection: "row",
            alignItems: "center",
          }}
        >
          {isLanding ? null : (
            <PressableScale
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel={t("common.back")}
              hitSlop={12}
              style={{ marginRight: SPACING.md + 2 }}
            >
              <ArrowLeft size={22} color={COLORS.warmBrown} />
            </PressableScale>
          )}
          <View style={{ flex: 1 }}>
            <Text style={[TYPE.title, { color: COLORS.warmBrown }]}>
              {isLanding ? t("tabs.services") : t("discover.title")}
            </Text>
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginTop: 1 }]}>
              {t("discover.subtitle")}
            </Text>
          </View>
        </GlassSurface>
      ) : null}

      {body}

      {/* Category picker: MULTI-SELECT. Options are COMPACT wrapped pills (many visible at once). "All"
          is a distinct pill at top that clears the selection; the Services + Places groups are
          collapsible (with a per-group selected count). Toggling a pill keeps the picker open. */}
      <PickerModal
        visible={catPickerOpen}
        testID="discover-category-picker"
        title={t("discover.categoryPickerTitle")}
        onClose={() => setCatPickerOpen(false)}
        insets={insets}
      >
        <View style={PILL_WRAP}>
          <CategoryPill
            testID="discover-catopt-all"
            label={t("discover.cat.all")}
            selected={selectedCats.length === 0}
            onPress={clearCategories}
          />
        </View>
        {allowedServiceCats.length > 0 ? (
          <>
            <GroupHeader
              testID="discover-catgroup-services"
              label={t("discover.groupServices")}
              count={servicesSelectedCount}
              expanded={servicesExpanded}
              onPress={() => setServicesExpanded((v) => !v)}
            />
            {servicesExpanded ? (
              <View style={PILL_WRAP}>
                {allowedServiceCats.map((c) => (
                  <CategoryPill
                    key={c.key}
                    testID={`discover-catopt-${c.key}`}
                    label={t(c.labelKey)}
                    selected={selectedCats.includes(c.key)}
                    onPress={() => toggleCategory(c.key)}
                  />
                ))}
              </View>
            ) : null}
          </>
        ) : null}
        {allowedPlaceCats.length > 0 ? (
          <>
            <GroupHeader
              testID="discover-catgroup-places"
              label={t("discover.groupPlaces")}
              count={placesSelectedCount}
              expanded={placesExpanded}
              onPress={() => setPlacesExpanded((v) => !v)}
            />
            {placesExpanded ? (
              <View style={PILL_WRAP}>
                {allowedPlaceCats.map((c) => (
                  <CategoryPill
                    key={c.key}
                    testID={`discover-catopt-${c.key}`}
                    label={t(c.labelKey)}
                    selected={selectedCats.includes(c.key)}
                    onPress={() => toggleCategory(c.key)}
                  />
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </PickerModal>

      {/* "Free on…" picker: the next 7 days + part of day. Picking a day turns the filter on; the
          list then shows only businesses with an open appointment slot that day. */}
      <PickerModal
        visible={freeOnPickerOpen}
        testID="discover-freeon-picker"
        title={t("discover.freeOnPickerTitle")}
        onClose={() => setFreeOnPickerOpen(false)}
        insets={insets}
      >
        <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, fontWeight: "700", marginBottom: SPACING.sm }]}>
          {t("discover.freeOnDay")}
        </Text>
        <View style={PILL_WRAP}>
          {freeDays.map((d) => (
            <CategoryPill
              key={d}
              testID={`discover-freeday-${d}`}
              label={dayLabel(d)}
              selected={freeOn?.date === d && !freeOn?.to}
              onPress={() => setFreeOn((prev) => ({ date: d, to: null, part: prev?.part ?? "any", time: prev?.time ?? null }))}
            />
          ))}
        </View>
        <Text
          style={[
            TYPE.footnote,
            { color: COLORS.mutedBrown, fontWeight: "700", marginTop: SPACING.md, marginBottom: SPACING.sm },
          ]}
        >
          {t("discover.freeOnTime")}
        </Text>
        <View style={PILL_WRAP}>
          {["any", "morning", "afternoon", "evening"].map((p) => (
            <CategoryPill
              key={p}
              testID={`discover-freepart-${p}`}
              label={t(`discover.part.${p}`)}
              selected={(freeOn?.part ?? "any") === p}
              onPress={() =>
                setFreeOn((prev) => ({ date: prev?.date ?? freeDays[0], to: prev?.to ?? null, part: p, time: null }))
              }
            />
          ))}
        </View>
        <Text style={[TYPE.caption, { color: COLORS.mutedBrown, marginTop: SPACING.md }]}>
          {t("discover.freeOnHint")}
        </Text>
      </PickerModal>

      {/* Area picker: free-text location search + All areas + Search near me (no enumerated
          neighborhoods — they don't scale as the catalog grows). */}
      <PickerModal
        visible={areaPickerOpen}
        testID="discover-area-picker"
        title={t("discover.areaPickerTitle")}
        onClose={() => setAreaPickerOpen(false)}
        insets={insets}
      >
        {/* Free-text location search (geocoded via Nominatim on submit). */}
        <Text
          style={[
            TYPE.caption,
            {
              color: COLORS.mutedBrown,
              fontWeight: "800",
              textTransform: "uppercase",
              letterSpacing: 0.4,
              marginBottom: SPACING.xs,
              paddingHorizontal: SPACING.xs,
            },
          ]}
        >
          {t("discover.searchLocation")}
        </Text>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            backgroundColor: COLORS.card,
            borderRadius: 14,
            borderWidth: 1.5,
            borderColor: COLORS.peach,
            paddingHorizontal: SPACING.md,
            marginBottom: SPACING.sm,
          }}
        >
          <MapPin size={16} color={COLORS.mutedBrown} />
          <TextInput
            accessibilityLabel={t("discover.searchLocationPlaceholder")}
            testID="discover-location-input"
            value={locationQuery}
            onChangeText={(v) => {
              setLocationQuery(v);
              if (locationNotFound) setLocationNotFound(false);
            }}
            onSubmitEditing={onSubmitLocation}
            placeholder={t("discover.searchLocationPlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            autoCorrect={false}
            returnKeyType="search"
            editable={!geocoding}
            style={[TYPE.subhead, { flex: 1, color: COLORS.warmBrown, paddingVertical: 12 }]}
          />
          {geocoding ? <ActivityIndicator size="small" color={COLORS.coral} /> : null}
        </View>
        {locationNotFound ? (
          <Text
            testID="discover-location-notfound"
            style={[
              TYPE.footnote,
              { color: COLORS.coral, fontWeight: "600", marginBottom: SPACING.sm, paddingHorizontal: SPACING.xs },
            ]}
          >
            {t("discover.locationNotFound")}
          </Text>
        ) : null}

        <PickerOption
          testID="discover-areaopt-all"
          label={t("discover.allAreas")}
          selected={!nearMe && locationLabel == null}
          onPress={onSelectAllAreas}
        />
        <PickerOption
          testID="discover-areaopt-near"
          label={t("discover.searchNearMe")}
          selected={nearMe}
          icon={Navigation}
          onPress={onSelectNearMe}
        />
      </PickerModal>
    </View>
  );
}

// A compact filter button that opens a picker. Highlighted coral when a non-default value is set.
// When `onClear` is given and the button is active, the trailing chevron becomes a ✕ that clears the
// filter directly (a quick escape without opening the picker).
function FilterButton({ testID, label, active, onPress, onClear, clearLabel, accessibilityLabel }) {
  const showClear = active && onClear;
  return (
    <PressableScale
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        // Shrinks (label truncates) instead of pushing the Area button off a 360pt screen; 44pt tall.
        flexShrink: 1,
        minHeight: 44,
        paddingHorizontal: SPACING.md,
        paddingVertical: SPACING.sm,
        borderRadius: RADIUS.chip,
        borderWidth: 1,
        borderColor: active ? COLORS.coral : COLORS.peach,
        backgroundColor: active ? COLORS.coral : COLORS.card,
      }}
    >
      <Text
        style={[
          TYPE.footnote,
          { flexShrink: 1, fontWeight: "700", color: active ? "#fff" : COLORS.warmBrown },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {showClear ? (
        <TouchableOpacity
          testID={`${testID}-clear`}
          onPress={onClear}
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          hitSlop={8}
        >
          <X size={14} color="#fff" />
        </TouchableOpacity>
      ) : (
        <ChevronDown size={14} color={active ? "#fff" : COLORS.mutedBrown} />
      )}
    </PressableScale>
  );
}

// A collapsible group header inside the category picker: label + selected-count + expand/collapse
// chevron. Tapping toggles the group's option list.
function GroupHeader({ testID, label, count, expanded, onPress }) {
  return (
    <TouchableOpacity
      testID={testID}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING.xs,
        marginTop: SPACING.sm,
        marginBottom: SPACING.xs,
        paddingHorizontal: SPACING.xs,
      }}
    >
      <Text
        style={[
          TYPE.caption,
          {
            color: COLORS.mutedBrown,
            fontWeight: "800",
            textTransform: "uppercase",
            letterSpacing: 0.4,
          },
        ]}
      >
        {label}
      </Text>
      {count > 0 ? (
        <Text
          testID={`${testID}-count`}
          style={[TYPE.caption, { color: COLORS.coral, fontWeight: "800" }]}
        >
          {`(${count})`}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      {expanded ? (
        <ChevronUp size={16} color={COLORS.mutedBrown} />
      ) : (
        <ChevronDown size={16} color={COLORS.mutedBrown} />
      )}
    </TouchableOpacity>
  );
}

// Bottom-sheet picker container (RN Modal + dim backdrop + handle + title + scrollable options),
// matching the app's existing PetPickerSheet anatomy.
function PickerModal({ visible, testID, title, onClose, insets, children }) {
  return (
    <SheetModal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingAnimatedView style={{ flex: 1, justifyContent: "flex-end" }}>
        <TouchableOpacity
          testID={testID ? `${testID}-backdrop` : undefined}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "transparent" /* dim drawn by SheetModal */,
          }}
          activeOpacity={1}
          onPress={onClose}
        />
        <View
          testID={testID}
          style={{
            backgroundColor: COLORS.cream,
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            maxHeight: "80%",
            paddingBottom: (insets?.bottom ?? 0) + 8,
          }}
        >
          <View style={{ alignItems: "center", paddingTop: 12, paddingBottom: 2 }}>
            <View style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: COLORS.peach }} />
          </View>
          <Text
            style={{
              fontSize: 18,
              fontWeight: "800",
              color: COLORS.warmBrown,
              textAlign: "center",
              paddingVertical: 12,
            }}
          >
            {title}
          </Text>
          <ScrollView
            style={{ paddingHorizontal: 16 }}
            contentContainerStyle={{ paddingBottom: 8 }}
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingAnimatedView>
    </SheetModal>
  );
}

// One selectable row in a picker: label (+ optional leading icon) and a Check when selected.
function PickerOption({ testID, label, selected, onPress, icon: Icon }) {
  return (
    <TouchableOpacity
      testID={testID}
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        padding: 14,
        borderRadius: 16,
        marginBottom: 8,
        backgroundColor: COLORS.card,
        borderWidth: 1.5,
        borderColor: selected ? COLORS.coral : COLORS.peach,
      }}
    >
      {Icon ? <Icon size={18} color={COLORS.coral} /> : null}
      <Text
        style={{
          flex: 1,
          fontSize: 15,
          fontWeight: "700",
          color: selected ? COLORS.warmBrown : COLORS.mutedBrown,
        }}
      >
        {label}
      </Text>
      {selected ? <Check size={20} color={COLORS.coral} /> : null}
    </TouchableOpacity>
  );
}

// Row of category pills wraps to as many lines as needed so many categories are visible at once.
const PILL_WRAP = {
  flexDirection: "row",
  flexWrap: "wrap",
  gap: SPACING.sm,
  marginBottom: SPACING.xs,
};

// A COMPACT, content-sized category chip for the category picker's wrapped grid (multi-select).
// Selected → coral border + tint + Check; otherwise a quiet peach outline.
function CategoryPill({ testID, label, selected, onPress }) {
  return (
    <TouchableOpacity
      testID={testID}
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: SPACING.md,
        paddingVertical: SPACING.sm,
        borderRadius: RADIUS.chip,
        borderWidth: 1.5,
        borderColor: selected ? COLORS.coral : COLORS.peach,
        backgroundColor: selected ? COLORS.coral + "18" : COLORS.card,
      }}
    >
      <Text
        style={[
          TYPE.footnote,
          { flexShrink: 1, fontWeight: "700", color: selected ? COLORS.coral : COLORS.mutedBrown },
        ]}
      >
        {label}
      </Text>
      {selected ? <Check size={14} color={COLORS.coral} /> : null}
    </TouchableOpacity>
  );
}

// iOS → the real Apple map; everywhere else → a clean placeholder (no key/engine), never a
// blank/gray map or crash.
function DiscoverMap({ markers, selectedIndex, onMarkerPress, onRegionChange, height, t, center }) {
  if (!isMapEngineOk()) {
    return (
      <Card
        testID="discover-map-placeholder"
        level="none"
        borderColor={COLORS.peach}
        style={{
          flex: 1,
          minHeight: 200,
          margin: SPACING.lg,
          padding: SPACING.xxl,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <MapIcon size={30} color={COLORS.mutedBrown} />
        <Text
          style={[
            TYPE.headline,
            { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md },
          ]}
        >
          {t("discover.mapComingSoonTitle")}
        </Text>
        <Text
          style={[
            TYPE.subhead,
            {
              color: COLORS.mutedBrown,
              fontWeight: "500",
              marginTop: SPACING.xs,
              textAlign: "center",
            },
          ]}
        >
          {t("discover.mapComingSoonBody")}
        </Text>
      </Card>
    );
  }
  return (
    <MapLocationView
      testID="discover-map"
      points={markers}
      selectedIndex={selectedIndex}
      onMarkerPress={onMarkerPress}
      onRegionChange={onRegionChange}
      interactive
      height={height}
      center={center}
    />
  );
}


// One unified result — a PROVIDER or a PLACE. Cards show name, category/capabilities, rating
// (RatingBadge) and distance. Providers show their capability chips; places show a single category
// chip. logo/photo are not in the unified projection, so a typed icon placeholder is shown.
// "Free 10:00 · 10:30 · 11:00": a provider's next open slots, in the PROVIDER's time zone (the slot is
// where the business is). Over a multi-day range each slot also shows its weekday.
function formatSlots(item, multiDay) {
  const slots = Array.isArray(item.next_slots) ? item.next_slots : [];
  if (slots.length === 0) return null;
  const locale = currentDateLocale();
  const timeZone = item.time_zone || undefined;
  return slots
    .map((s) => {
      const d = new Date(s.start);
      const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
      return multiDay ? `${d.toLocaleDateString(locale, { weekday: "short", timeZone })} ${time}` : time;
    })
    .join(" · ");
}

function ResultCard({ item, onPress, t, selected, multiDay }) {
  const slotsText = formatSlots(item, multiDay);
  const isPlace = item.type === "place";
  const caps = Array.isArray(item.capabilities) ? item.capabilities : [];
  const km = formatKm(item.distance_km);
  return (
    <PressableScale
      testID={`discover-card-${item.id}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={{ marginBottom: SPACING.md + 2 }}
    >
      <Card
        level="sm"
        borderColor={selected ? COLORS.coral : COLORS.peach}
        style={{
          padding: SPACING.lg,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACING.md + 2,
          // Never `undefined`: it overrode Card's 1px border with nothing, and on Android the card's shadow then drew as a
          // square box behind the rounded corners (only the selected card, with its 2px border, looked right; QA P-05).
          borderWidth: selected ? 2 : 1,
        }}
      >
        {selected ? <View testID={`discover-card-${item.id}-selected`} /> : null}
        <View
          style={{
            width: 52,
            height: 52,
            borderRadius: RADIUS.control - 2,
            backgroundColor: COLORS.sand,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          {isPlace ? (
            <MapPin size={24} color={COLORS.coral} />
          ) : (
            <Store size={24} color={COLORS.coral} />
          )}
        </View>

        <View style={{ flex: 1 }}>
          <Text
            style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}
            numberOfLines={1}
          >
            {item.name}
          </Text>

          {/* Providers → capability chips; places → one category chip. */}
          {isPlace ? (
            item.category ? (
              <View
                style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs }}
              >
                <View
                  testID={`discover-placecat-${item.id}-${item.category}`}
                  style={{
                    paddingHorizontal: SPACING.sm,
                    paddingVertical: 2,
                    borderRadius: RADIUS.chip,
                    backgroundColor: COLORS.coral + "14",
                    borderWidth: 1,
                    borderColor: COLORS.peach,
                  }}
                >
                  <Text style={[TYPE.caption, { color: COLORS.coral, fontWeight: "700" }]}>
                    {t(`discover.placeCat.${item.category}`, { defaultValue: item.category })}
                  </Text>
                </View>
              </View>
            ) : null
          ) : caps.length > 0 ? (
            <View
              style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs }}
            >
              {caps.map((c) => (
                <View
                  key={c}
                  testID={`discover-cap-${item.id}-${c}`}
                  style={{
                    paddingHorizontal: SPACING.sm,
                    paddingVertical: 2,
                    borderRadius: RADIUS.chip,
                    backgroundColor: COLORS.coral + "14",
                    borderWidth: 1,
                    borderColor: COLORS.peach,
                  }}
                >
                  <Text style={[TYPE.caption, { color: COLORS.coral, fontWeight: "700" }]}>
                    {t(`discover.cap.${c}`)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACING.md,
              marginTop: SPACING.xs,
            }}
          >
            <RatingBadge avgRating={item.avg_rating} reviewCount={item.review_count} />
            {km != null ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <Navigation size={12} color={COLORS.mutedBrown} />
                <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>
                  {t("discover.distanceKm", { km })}
                </Text>
              </View>
            ) : null}
          </View>

          {item.address ? (
            <Text
              style={[
                TYPE.subhead,
                { color: COLORS.mutedBrown, fontWeight: "500", marginTop: SPACING.xs },
              ]}
              numberOfLines={1}
            >
              {item.address}
            </Text>
          ) : null}

          {slotsText ? (
            <View
              testID={`discover-slots-${item.id}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: SPACING.xs }}
            >
              <CalendarClock size={13} color={COLORS.coral} />
              <Text
                style={[TYPE.footnote, { flex: 1, color: COLORS.coral, fontWeight: "700" }]}
                numberOfLines={1}
              >
                {t("discover.freeSlots", { slots: slotsText })}
              </Text>
            </View>
          ) : null}
        </View>

        <ChevronRight size={20} color={COLORS.mutedBrown} />
      </Card>
    </PressableScale>
  );
}

function EmptyState({ title, body, testID, action }) {
  return (
    <Card
      testID={testID}
      level="none"
      borderColor={COLORS.peach}
      style={{ padding: SPACING.xxl + SPACING.xs, alignItems: "center" }}
    >
      <Store size={32} color={COLORS.mutedBrown} />
      <Text
        style={[
          TYPE.headline,
          { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md },
        ]}
      >
        {title}
      </Text>
      <Text
        style={[
          TYPE.subhead,
          {
            color: COLORS.mutedBrown,
            fontWeight: "500",
            marginTop: SPACING.xs + 2,
            textAlign: "center",
          },
        ]}
      >
        {body}
      </Text>
      {action ?? null}
    </Card>
  );
}

function ErrorState({ onRetry, t }) {
  return (
    <Card
      testID="discover-error"
      level="none"
      borderColor={COLORS.peach}
      style={{ padding: SPACING.xxl + SPACING.xs, alignItems: "center" }}
    >
      <Store size={32} color={COLORS.mutedBrown} />
      <Text
        style={[
          TYPE.headline,
          { color: COLORS.warmBrown, fontWeight: "800", marginTop: SPACING.md },
        ]}
      >
        {t("discover.loadErrorTitle")}
      </Text>
      <Text
        style={[
          TYPE.subhead,
          {
            color: COLORS.mutedBrown,
            fontWeight: "500",
            marginTop: SPACING.xs + 2,
            textAlign: "center",
          },
        ]}
      >
        {t("discover.loadErrorBody")}
      </Text>
      <PressableScale
        testID="discover-retry"
        onPress={onRetry}
        accessibilityRole="button"
        style={{
          marginTop: SPACING.md,
          paddingHorizontal: SPACING.lg,
          paddingVertical: SPACING.sm + 2,
          borderRadius: RADIUS.chip,
          backgroundColor: COLORS.coral,
        }}
      >
        <Text style={[TYPE.subhead, { color: "#fff", fontWeight: "800" }]}>
          {t("common.retry")}
        </Text>
      </PressableScale>
    </Card>
  );
}

// The smart-search banner's words, by kind of ask.
const SMART_SEARCH_KEY = {
  availability: "discover.smartSearch",
  business: "discover.smartSearchBusiness",
  product: "discover.smartSearchProduct",
};

// "Walkers · Mon 14 Dec · at 09:00 · near you" — what a typed or spoken search will look for.
function summarizeIntent(intent, { t, dayLabel }) {
  if (!intent) return null;
  const near = (on) => (on ? t("discover.nearYou") : null);
  const cat = (key) => (key && CATEGORY_LABEL_KEY[key] ? t(CATEGORY_LABEL_KEY[key]) : null);
  let parts;
  if (intent.kind === "product") {
    const p = intent.product ?? {};
    parts = [p.terms || (p.kind ? t(`discover.productKind.${p.kind}`) : null), p.species ? t(`discover.species.${p.species}`, { defaultValue: "" }) || null : null, near(p.nearMe)];
  } else if (intent.kind === "business") {
    parts = [cat(intent.category), intent.terms || null, intent.openNow ? t("discover.openNow") : null, near(intent.nearMe)];
  } else {
    parts = [
      cat(intent.category),
      intent.to ? `${dayLabel(intent.date)} – ${dayLabel(intent.to)}` : dayLabel(intent.date),
      intent.time ? t("discover.atTime", { time: intent.time }) : intent.part !== "any" ? t(`discover.part.${intent.part}`) : null,
      near(intent.nearMe),
    ];
  }
  return parts.filter(Boolean).join(" · ");
}
