// Guided Quick add: one question at a time ("Rabies vaccine: done? when?"), answered by voice or text. The keys are the
// server's (web utils/smartEntry/guided.js); the server writes what the model sees, the app only names the topic.

export const GUIDED_TOPICS = Object.freeze([
  "rabies",
  "core_vaccine",
  "deworming",
  "flea_tick",
  "food",
  "walks",
  "weight",
  "medications",
  "allergies",
  "conditions",
]);

// Vaccines and walks are asked only where they make sense: a dog or a cat gets the vaccine questions, only a dog is asked
// about walks. Any other species gets the rest.
const VACCINES = new Set(["rabies", "core_vaccine"]);

const kind = (species) => {
  const s = String(species || "").toLowerCase();
  if (["dog", "perro", "perra"].includes(s)) return "dog";
  if (["cat", "gato", "gata"].includes(s)) return "cat";
  return "other";
};

/** The questions for this pet, in order. `only` (from onboarding's first interview) narrows them to what the owner picked. */
export function guidedTopicsFor(species, only = null) {
  const k = kind(species);
  return GUIDED_TOPICS.filter((topic) => {
    if (Array.isArray(only) && !only.includes(topic)) return false;
    if (VACCINES.has(topic)) return k !== "other";
    if (topic === "walks") return k === "dog";
    return true;
  });
}

/** ?topics=rabies,food → the known topic keys in it, or null when there are none (ask everything). */
export function readTopicsParam(value) {
  const list = String(Array.isArray(value) ? value[0] : value || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => GUIDED_TOPICS.includes(s));
  return list.length > 0 ? list : null;
}
