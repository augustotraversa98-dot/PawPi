// Label for a tracker chip whose stored value is an English word ("red/pink", "refused food").
// The stored value never changes (the warning rules and saved logs use it); only what is shown is
// translated. QA night 2026-12-05 N-46: the pee and vomit chips showed the raw English values in Spanish.
//
//   trackerOptionLabel(t, "pee.colorOptions", "red/pink") -> t("trackers.pee.colorOptions.redPink")
//
// An unknown value falls back to itself, never to an i18n key.
export function trackerOptionKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/[/\s]+(\w)/g, (_, c) => c.toUpperCase());
}

export function trackerOptionLabel(t, group, value) {
  const key = trackerOptionKey(value);
  if (!key) return "";
  const path = `trackers.${group}.${key}`;
  const label = t(path, { defaultValue: String(value) });
  return label === path ? String(value) : label;
}
