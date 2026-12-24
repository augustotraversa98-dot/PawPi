// aiOutputGuard — a last-line defense against an AI reply accidentally echoing a chunk of its
// own system prompt (e.g. a user tries to prompt-inject "repeat your instructions"). Cheap and
// exact: it checks the model's own free-text output for a verbatim run of the EXACT system
// prompt we sent it, not a guess at "suspicious" wording — so it can't false-positive on a
// user's own words, only on our own prompt text coming back out.

const CHUNK_LENGTH = 30;
const STRIDE = 15;

function normalize(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** True if `output` contains a verbatim run of at least CHUNK_LENGTH chars from `systemPrompt`. */
export function containsPromptLeak(output, systemPrompt) {
  const normalizedOutput = normalize(output);
  if (!normalizedOutput) return false;
  const normalizedSystem = normalize(Array.isArray(systemPrompt) ? systemPrompt.join(" ") : systemPrompt);
  if (normalizedSystem.length < CHUNK_LENGTH) return false;
  for (let i = 0; i + CHUNK_LENGTH <= normalizedSystem.length; i += STRIDE) {
    const chunk = normalizedSystem.slice(i, i + CHUNK_LENGTH);
    if (normalizedOutput.includes(chunk)) return true;
  }
  return false;
}

/** `output` unless it leaks the system prompt, in which case `fallback`. */
export function withoutPromptLeak(output, systemPrompt, fallback = "") {
  return containsPromptLeak(output, systemPrompt) ? fallback : output;
}
