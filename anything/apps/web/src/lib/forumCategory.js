// Community forum categories. The app stores the English key ("Health") and translates it on screen
// (community.category.*). A thread written by an older client, a seed script or by hand can carry the
// category in Spanish ("Salud") or in another case ("health"); the app then showed the raw key
// "community.category.Salud" and the "Health" filter missed the thread. These helpers map every known
// spelling to the stored key. Twin of apps/mobile/src/utils/forumCategory.js.

export const FORUM_CATEGORY_KEYS = ["Health", "Food", "Training", "Behavior", "General"];

// Lowercase, accent-free spelling → stored key. English and Spanish names, plus common synonyms.
const ALIASES = {
  health: "Health",
  salud: "Health",
  food: "Food",
  comida: "Food",
  alimentacion: "Food",
  nutrition: "Food",
  nutricion: "Food",
  training: "Training",
  entrenamiento: "Training",
  adiestramiento: "Training",
  behavior: "Behavior",
  behaviour: "Behavior",
  comportamiento: "Behavior",
  conducta: "Behavior",
  general: "General",
};

const fold = (value) =>
  String(value ?? "")
    .trim()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** The stored key for any known spelling ("Salud", " health ") → "Health"; null when unknown or empty. */
export function forumCategoryKey(value) {
  return ALIASES[fold(value)] ?? null;
}

/**
 * The category to store for a typed/sent value: a known spelling becomes its key, empty becomes "General",
 * anything else is kept as sent (trimmed, at most 40 characters) so no client's value is lost.
 */
export function normalizeForumCategory(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "General";
  return forumCategoryKey(trimmed) ?? trimmed.slice(0, 40);
}

/**
 * Every LOWERCASE spelling that means the same category as `value`, for a list filter that compares
 * lower(category): "Health" → ["health", "salud"]. An unknown value matches only itself.
 */
export function forumCategorySpellings(value) {
  const key = forumCategoryKey(value);
  const own = String(value ?? "").trim().toLowerCase();
  if (!key) return [own];
  const spellings = new Set([own]);
  for (const [alias, aliasKey] of Object.entries(ALIASES)) {
    if (aliasKey === key) spellings.add(alias);
  }
  // Accented Spanish spellings as people type them.
  if (key === "Food") ["alimentación", "nutrición"].forEach((s) => spellings.add(s));
  return [...spellings];
}
