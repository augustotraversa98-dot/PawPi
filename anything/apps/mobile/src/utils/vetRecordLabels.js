// Vet Record chips are stored as fixed values (see AddVetRecordModal): allergy severity as
// "Mild" / "Moderate" / "Severe", condition status as "active" / "managed" / "resolved".
// Older rows can hold free text in either language ("mild", "leve"). Show them in the
// reader's language; anything unrecognised is shown as typed. (QA 2026-12-04: a Spanish
// user picking "Leve" saw "Severidad Mild".)
const SEVERITY_KEYS = {
  mild: "sevMild",
  leve: "sevMild",
  moderate: "sevModerate",
  moderada: "sevModerate",
  severe: "sevSevere",
  grave: "sevSevere",
};

const STATUS_KEYS = {
  active: "stActive",
  activa: "stActive",
  managed: "stManaged",
  controlada: "stManaged",
  resolved: "stResolved",
  resuelta: "stResolved",
};

function label(t, map, value) {
  if (value == null || value === "") return "";
  const key = map[String(value).trim().toLowerCase()];
  return key ? t(`health.vetRecord.addForm.${key}`) : String(value);
}

export const allergySeverityLabel = (t, value) => label(t, SEVERITY_KEYS, value);
export const conditionStatusLabel = (t, value) => label(t, STATUS_KEYS, value);
