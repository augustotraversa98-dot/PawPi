// The reward line on a lost-pet alert. The reward is free text the owner typed, so it is often just the word
// itself ("Recompensa", "Reward", "Sí"): the alert then read "Reward: Recompensa" (or "Recompensa: Recompensa").
// A value that only says "there is a reward" shows the translated "Reward offered"; a typed "Recompensa: $100"
// loses its own label so it is not printed twice. Anything else reads "<Reward>: <value>".
// Twin of apps/mobile/src/utils/rewardText.js (the app's lost-pet alert and emergency card).

const fold = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s!¡.:;,]+/g, " ")
    .trim();

// Folded phrases that only say a reward exists.
const ONLY_SAYS_REWARD = new Set([
  "reward",
  "rewards",
  "reward offered",
  "yes",
  "recompensa",
  "con recompensa",
  "hay recompensa",
  "se ofrece recompensa",
  "ofrezco recompensa",
  "si",
]);

const LABEL_PREFIX = /^\s*(reward|recompensa)\s*[:\-–—]\s*/i;

/**
 * { offered: true } when the text only says a reward exists, otherwise { value } with any typed
 * "Reward:" / "Recompensa:" label removed. null when there is no reward.
 */
export function parseReward(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (ONLY_SAYS_REWARD.has(fold(raw))) return { offered: true };
  const rest = raw.replace(LABEL_PREFIX, "").trim();
  if (!rest || ONLY_SAYS_REWARD.has(fold(rest))) return { offered: true };
  return { value: rest };
}

/** The reward line for the public tag page, from its copy ({ reward: "Reward: {value}", rewardOffered }), or null. */
export function rewardLine(value, copy) {
  const reward = parseReward(value);
  if (!reward) return null;
  if (reward.offered) return copy.rewardOffered;
  return copy.reward.replace("{value}", () => reward.value);
}
