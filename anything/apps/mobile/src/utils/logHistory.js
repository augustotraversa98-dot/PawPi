// Registrar > Historial (Tats, Dec 2026: "everything that is logged, for the owner to find it easy and adjust it, add
// notes"). Pure helpers over GET /api/health/log-history entries: { type, id, at, notes, data }.

import { toDateStr } from "./wellnessLog";
import { careNoteText, MEAL_TYPE_KEYS } from "./doneTodayCare";

export const HISTORY_TYPES = ["food", "walk", "poo", "pee", "vomit", "weight", "mobility", "general_check"];

// The filter chips: a few groups the owner thinks in, not one chip per table.
export const HISTORY_FILTERS = [
  { key: "all", types: null },
  { key: "food", types: ["food"] },
  { key: "walk", types: ["walk"] },
  { key: "bathroom", types: ["poo", "pee", "vomit"] },
  { key: "other", types: ["weight", "mobility", "general_check"] },
];

export const HISTORY_ICONS = {
  food: "🍽️",
  water: "💧",
  walk: "🚶",
  poo: "💩",
  pee: "💦",
  vomit: "🤢",
  weight: "⚖️",
  mobility: "🦴",
  general_check: "🔍",
};

const isWater = (e) => e?.type === "food" && e?.data?.meal_type === "water";

export function historyIcon(entry) {
  return isWater(entry) ? HISTORY_ICONS.water : HISTORY_ICONS[entry?.type] || "📋";
}

/** The entry's title in words: a meal shows its meal ("Cena", "Desayuno"), the rest their kind. */
export function historyTitle(entry, t) {
  if (!entry) return "";
  if (entry.type === "food") {
    const meal = String(entry.data?.meal_type ?? "").trim();
    if (meal === "water") return t("health.logHistory.types.water");
    if (MEAL_TYPE_KEYS.has(meal.toLowerCase())) return t(`trackers.foodWater.mealTypes.${meal.toLowerCase()}`);
    return meal || t("health.logHistory.types.food");
  }
  return t(`health.logHistory.types.${entry.type}`, { defaultValue: entry.type });
}

/** A short detail line from the data the owner typed (numbers and names only, never raw option keys). */
export function historyDetail(entry) {
  const d = entry?.data || {};
  switch (entry?.type) {
    case "food":
      return [d.food_name, d.amount].filter(Boolean).join(" · ");
    case "walk": {
      const parts = [];
      if (Number(d.duration_minutes) > 0) parts.push(`${Number(d.duration_minutes)} min`);
      if (Number(d.distance) > 0) parts.push(`${Number(d.distance)} km`);
      return parts.join(" · ");
    }
    case "weight":
      return d.weight != null ? `${Number(d.weight)} ${d.weight_unit || ""}`.trim() : "";
    case "vomit":
      return Number(d.number_of_episodes) > 1 ? `×${Number(d.number_of_episodes)}` : "";
    default:
      return "";
  }
}

/** The note the owner wrote on the entry (never the old auto text), or null. */
export const historyNote = (entry) => careNoteText(entry);

/** Pure: entries of the chosen filter, grouped by local day, newest day first: [{ day: 'YYYY-MM-DD', entries }]. */
export function groupHistory(entries, filterKey = "all") {
  const filter = HISTORY_FILTERS.find((f) => f.key === filterKey) ?? HISTORY_FILTERS[0];
  const days = new Map();
  for (const e of entries || []) {
    if (!e || e.id == null || !e.at) continue;
    if (filter.types && !filter.types.includes(e.type)) continue;
    const day = toDateStr(e.at);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(e);
  }
  return [...days.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, list]) => ({ day, entries: list.sort((a, b) => new Date(b.at) - new Date(a.at)) }));
}

/** The shape CareNoteSheet reads ({ key, id, at, note }) for a history entry. */
export function historyAsCareEntry(entry) {
  if (!entry) return null;
  return { key: `${entry.type}:${entry.id}`, kind: entry.type, id: entry.id, at: entry.at, note: historyNote(entry) };
}

// Search ("type search", Tats Dec 2026): case and accents never matter, so "cafe" finds "Café" and "vomito" finds "Vómito".
export const foldForSearch = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * Pure: does the entry match what the owner typed? Every word must appear somewhere in what the owner SEES for the entry:
 * its title ("Cena"), its kind ("Comida"), the detail line, the note, and the day label passed in ("martes 9 de diciembre").
 */
export function historyMatches(entry, query, t, dayText = "") {
  const words = foldForSearch(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  if (!entry) return false;
  const hay = foldForSearch(
    [
      historyTitle(entry, t),
      t(`health.logHistory.types.${entry.type}`, { defaultValue: entry.type }),
      historyDetail(entry),
      historyNote(entry),
      entry.data?.food_name,
      dayText,
    ]
      .filter(Boolean)
      .join(" "),
  );
  return words.every((w) => hay.includes(w));
}
