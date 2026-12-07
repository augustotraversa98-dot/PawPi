// Whether typed text reads as one email address ("name@example.com"). Surrounding spaces are ignored (a pasted
// address or a keyboard suggestion often ends with one); send the trimmed text.
export function isEmailLike(raw) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw ?? "").trim());
}
