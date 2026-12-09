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

/** The questions for this pet, in order. */
export function guidedTopicsFor(species) {
  const k = kind(species);
  return GUIDED_TOPICS.filter((topic) => {
    if (VACCINES.has(topic)) return k !== "other";
    if (topic === "walks") return k === "dog";
    return true;
  });
}
