// The words the app asks the speech-to-text provider to listen for: the pets' names, so "Mango" is not heard as "mango".
// A hint only, never instructions: letters, digits, spaces, apostrophes and hyphens; at most 10 terms of 40 characters.

export const MAX_KEYTERMS = 10;
const MAX_KEYTERM_LENGTH = 40;
const ALLOWED = /^[\p{L}\p{N}][\p{L}\p{N} '’-]*$/u;

/** "Mango, Luna" (a form field) → ["Mango", "Luna"]. Anything else → []. */
export function readKeyterms(raw) {
  if (typeof raw !== "string" || raw.length > 1000) return [];
  const terms = [];
  for (const part of raw.split(",")) {
    const term = part.replace(/\s+/g, " ").trim();
    if (!term || term.length > MAX_KEYTERM_LENGTH || !ALLOWED.test(term)) continue;
    if (!terms.some((t) => t.toLowerCase() === term.toLowerCase())) terms.push(term);
    if (terms.length === MAX_KEYTERMS) break;
  }
  return terms;
}
