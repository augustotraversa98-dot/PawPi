// Community forum categories on screen. The app stores the English key ("Health") and translates it
// (community.category.*). A thread can carry its category in Spanish ("Salud") or another case
// ("health") when an older client, a seed script or a hand edit wrote it; Community then showed the raw
// key "community.category.Salud". These helpers map every known spelling to the key, so the label is
// always translated. Twin of apps/web/src/lib/forumCategory.js (the server normalizes new writes).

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
 * The category label in the app's language. A known spelling is translated; an unknown category is shown
 * as stored (never as a raw "community.category.*" key); an empty one reads as General.
 */
export function forumCategoryLabel(value, t) {
  const raw = String(value ?? "").trim();
  const key = raw ? forumCategoryKey(raw) : "General";
  if (!key) return raw;
  const i18nKey = `community.category.${key}`;
  const label = t(i18nKey);
  return label && label !== i18nKey ? label : raw || key;
}
