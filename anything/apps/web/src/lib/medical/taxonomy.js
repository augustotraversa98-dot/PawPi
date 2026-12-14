// The coded vocabulary of a medical record: stable English keys, with their EN + ES labels and the words a vet
// actually writes.
//
// WHY. Most of a pet's record is free text today, so a question like "which dogs are due for rabies" is a string
// search: "Antirrábica", "Rabia", "Rabies" and "antirrabica (ref.)" are four different records of the same dose, and
// the daycare's required-vaccine check compares names letter by letter, so it reports a vaccinated pet as missing.
//
// THE RULE, everywhere these are used: a CODE BESIDE THE TEXT, never instead of it. What the vet wrote is kept
// exactly as written — medico-legally it has to be, and the detail in a note is the point of the note. The code sits
// next to it so the row can be found, counted and compared. Nothing here guesses: `match*` returns null when it is
// not sure, and the vet is asked. A null code is always allowed.
//
// The keys follow migration 0178's rule for `pets.species`: a stable English key in the database, never translated
// text, with the label looked up for display. Translations live here and nowhere else.
//
// NOT YET CLINICALLY REVIEWED. The vaccine list and what each covers were written from Argentine practice as it is
// commonly described; a vet must review it before anything depends on it for a medical decision (a daycare's
// required-dose check included). Until then it is a search aid.

const strip = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// ── the code sets ────────────────────────────────────────────────────────────

/** Migration 0178's eight keys. The clinic file and the owner's pets use the same ones. */
export const SPECIES = Object.freeze(["dog", "cat", "bird", "horse", "reptile", "small_mammal", "fish", "other"]);

/** Why the animal came in. The one code a clinic sorts its day by. */
export const VISIT_TYPES = Object.freeze([
  "checkup",
  "vaccination",
  "illness",
  "injury",
  "surgery",
  "dental",
  "follow_up",
  "emergency",
  "euthanasia",
  "other",
]);

/** What a diagnosis or a long-standing condition is about. Several may apply to one row. */
export const BODY_SYSTEMS = Object.freeze([
  "skin",
  "ears",
  "eyes",
  "teeth",
  "digestive",
  "urinary",
  "kidney",
  "heart",
  "respiratory",
  "joints",
  "nervous",
  "endocrine",
  "reproductive",
  "blood",
  "cancer",
  "behaviour",
  "parasites",
  "other",
]);

export const ALLERGEN_KINDS = Object.freeze(["food", "medication", "environment", "flea", "contact", "other"]);

export const ALLERGY_SEVERITIES = Object.freeze(["mild", "moderate", "severe", "anaphylactic"]);

/** How often a medicine is given. The free-text dose ("1/2 comprimido") stays beside it. */
export const MED_FREQUENCIES = Object.freeze([
  "once",
  "once_daily",
  "twice_daily",
  "three_times_daily",
  "every_8h",
  "every_12h",
  "weekly",
  "fortnightly",
  "monthly",
  "quarterly",
  "as_needed",
  "other",
]);

/** Matches `pet_preventive_treatments.treatment_type`, which already uses these. */
export const PREVENTIVE_KINDS = Object.freeze(["deworming", "flea_tick", "heartworm", "other"]);

/** The diseases a dose protects against. This, not the vaccine's name, is what a required-dose check should ask. */
export const VACCINE_DISEASES = Object.freeze([
  "rabies",
  "distemper",
  "parvovirus",
  "hepatitis",
  "parainfluenza",
  "leptospirosis",
  "coronavirus",
  "bordetella",
  "feline_rhinotracheitis",
  "calicivirus",
  "panleukopenia",
  "feline_leukemia",
  "leishmania",
  "giardia",
]);

/**
 * The vaccines an Argentine clinic gives, each with what it covers and the words vets write for it.
 * `aliases` are matched after accents, case and punctuation are stripped, so "Antirrábica" and "antirrabica" are one.
 */
export const VACCINES = Object.freeze([
  {
    key: "rabies",
    species: ["dog", "cat"],
    covers: ["rabies"],
    es: "Antirrábica",
    en: "Rabies",
    aliases: [
      "antirrabica",
      "antirabica",
      "anti rabica",
      "anti rrabica",
      "rabica",
      "rrabica",
      "rabia",
      "rabies",
      "antirrabia",
      "ar",
      "vanguard r",
      "nobivac r",
    ],
  },
  {
    key: "canine_quintuple",
    species: ["dog"],
    covers: ["distemper", "hepatitis", "parvovirus", "parainfluenza", "leptospirosis"],
    es: "Quíntuple canina",
    en: "Canine five-in-one",
    aliases: ["quintuple", "5ple", "quintuple canina", "v5", "dhppi l", "dhppil", "dhlpp", "da2ppl"],
  },
  {
    key: "canine_sextuple",
    species: ["dog"],
    covers: ["distemper", "hepatitis", "parvovirus", "parainfluenza", "leptospirosis", "coronavirus"],
    es: "Séxtuple canina",
    en: "Canine six-in-one",
    aliases: ["sextuple", "6ple", "sextuple canina", "v6", "dhppi lc", "dhppilc"],
  },
  {
    key: "canine_octuple",
    species: ["dog"],
    covers: ["distemper", "hepatitis", "parvovirus", "parainfluenza", "leptospirosis", "coronavirus"],
    es: "Óctuple canina",
    en: "Canine eight-in-one",
    aliases: ["octuple", "8ple", "octuple canina", "v8"],
  },
  {
    key: "kennel_cough",
    species: ["dog"],
    covers: ["bordetella", "parainfluenza"],
    es: "Tos de las perreras",
    en: "Kennel cough",
    aliases: [
      "tos de las perreras",
      "traqueobronquitis",
      "bordetella",
      "kennel cough",
      "kc",
      "bronchicine",
      "nobivac kc",
    ],
  },
  {
    key: "leptospirosis",
    species: ["dog"],
    covers: ["leptospirosis"],
    es: "Leptospirosis",
    en: "Leptospirosis",
    aliases: ["leptospirosis", "lepto", "leptospira"],
  },
  {
    key: "leishmania",
    species: ["dog"],
    covers: ["leishmania"],
    es: "Leishmaniasis",
    en: "Leishmaniasis",
    aliases: ["leishmania", "leishmaniasis", "letifend", "canileish"],
  },
  {
    key: "giardia",
    species: ["dog"],
    covers: ["giardia"],
    es: "Giardia",
    en: "Giardia",
    aliases: ["giardia", "giardiasis"],
  },
  {
    key: "feline_triple",
    species: ["cat"],
    covers: ["feline_rhinotracheitis", "calicivirus", "panleukopenia"],
    es: "Triple felina",
    en: "Feline three-in-one",
    aliases: ["triple felina", "triple", "3ple", "3ple fel", "tricat", "fvrcp", "trivalente felina"],
  },
  {
    key: "feline_cuadruple",
    species: ["cat"],
    covers: ["feline_rhinotracheitis", "calicivirus", "panleukopenia", "feline_leukemia"],
    es: "Cuádruple felina",
    en: "Feline four-in-one",
    aliases: ["cuadruple felina", "cuadruple", "4ple", "fvrcp leucemia", "tetravalente felina"],
  },
  {
    key: "feline_leukemia",
    species: ["cat"],
    covers: ["feline_leukemia"],
    es: "Leucemia felina",
    en: "Feline leukaemia",
    aliases: ["leucemia felina", "leucemia", "felv", "feline leukemia"],
  },
]);

export const VACCINE_KEYS = Object.freeze(VACCINES.map((v) => v.key));

// ── labels (EN + ES), the only place a key is turned into words ───────────────

const L = (en, es) => ({ en, es });

export const LABELS = Object.freeze({
  species: {
    dog: L("Dog", "Perro"),
    cat: L("Cat", "Gato"),
    bird: L("Bird", "Ave"),
    horse: L("Horse", "Caballo"),
    reptile: L("Reptile", "Reptil"),
    small_mammal: L("Small mammal", "Pequeño mamífero"),
    fish: L("Fish", "Pez"),
    other: L("Other", "Otro"),
  },
  visit_type: {
    checkup: L("Check-up", "Control"),
    vaccination: L("Vaccination", "Vacunación"),
    illness: L("Illness", "Enfermedad"),
    injury: L("Injury", "Lesión"),
    surgery: L("Surgery", "Cirugía"),
    dental: L("Dental", "Odontología"),
    follow_up: L("Follow-up", "Seguimiento"),
    emergency: L("Emergency", "Urgencia"),
    euthanasia: L("Euthanasia", "Eutanasia"),
    other: L("Other", "Otro"),
  },
  body_system: {
    skin: L("Skin", "Piel"),
    ears: L("Ears", "Oídos"),
    eyes: L("Eyes", "Ojos"),
    teeth: L("Teeth", "Dientes"),
    digestive: L("Digestive", "Digestivo"),
    urinary: L("Urinary", "Urinario"),
    kidney: L("Kidneys", "Riñones"),
    heart: L("Heart", "Corazón"),
    respiratory: L("Respiratory", "Respiratorio"),
    joints: L("Joints", "Articulaciones"),
    nervous: L("Nervous system", "Sistema nervioso"),
    endocrine: L("Hormonal", "Hormonal"),
    reproductive: L("Reproductive", "Reproductivo"),
    blood: L("Blood", "Sangre"),
    cancer: L("Cancer", "Cáncer"),
    behaviour: L("Behaviour", "Conducta"),
    parasites: L("Parasites", "Parásitos"),
    other: L("Other", "Otro"),
  },
  allergen_kind: {
    food: L("Food", "Alimento"),
    medication: L("Medication", "Medicamento"),
    environment: L("Environment", "Ambiente"),
    flea: L("Fleas", "Pulgas"),
    contact: L("Contact", "Contacto"),
    other: L("Other", "Otro"),
  },
  allergy_severity: {
    mild: L("Mild", "Leve"),
    moderate: L("Moderate", "Moderada"),
    severe: L("Severe", "Grave"),
    anaphylactic: L("Anaphylactic", "Anafiláctica"),
  },
  med_frequency: {
    once: L("Once", "Una vez"),
    once_daily: L("Once a day", "Una vez por día"),
    twice_daily: L("Twice a day", "Dos veces por día"),
    three_times_daily: L("Three times a day", "Tres veces por día"),
    every_8h: L("Every 8 hours", "Cada 8 horas"),
    every_12h: L("Every 12 hours", "Cada 12 horas"),
    weekly: L("Weekly", "Semanal"),
    fortnightly: L("Every two weeks", "Cada dos semanas"),
    monthly: L("Monthly", "Mensual"),
    quarterly: L("Every three months", "Cada tres meses"),
    as_needed: L("As needed", "Según necesidad"),
    other: L("Other", "Otro"),
  },
  preventive_kind: {
    deworming: L("Deworming", "Desparasitación"),
    flea_tick: L("Fleas and ticks", "Pulgas y garrapatas"),
    heartworm: L("Heartworm", "Dirofilaria"),
    other: L("Other", "Otro"),
  },
  vaccine_disease: {
    rabies: L("Rabies", "Rabia"),
    distemper: L("Distemper", "Moquillo"),
    parvovirus: L("Parvovirus", "Parvovirus"),
    hepatitis: L("Infectious hepatitis", "Hepatitis infecciosa"),
    parainfluenza: L("Parainfluenza", "Parainfluenza"),
    leptospirosis: L("Leptospirosis", "Leptospirosis"),
    coronavirus: L("Coronavirus", "Coronavirus"),
    bordetella: L("Bordetella", "Bordetella"),
    feline_rhinotracheitis: L("Feline rhinotracheitis", "Rinotraqueítis felina"),
    calicivirus: L("Calicivirus", "Calicivirus"),
    panleukopenia: L("Panleukopenia", "Panleucopenia"),
    feline_leukemia: L("Feline leukaemia", "Leucemia felina"),
    leishmania: L("Leishmania", "Leishmania"),
    giardia: L("Giardia", "Giardia"),
  },
});

/** The words for a key in one language, or the key itself when it is not one we know. */
export function labelFor(set, key, lang = "es") {
  const entry = LABELS[set]?.[key];
  if (!entry) return key == null ? "" : String(key);
  return lang === "en" ? entry.en : entry.es;
}

/** [{ key, label }] for a picker, in the order the set declares. */
export function optionsFor(set, lang = "es") {
  const entries = LABELS[set];
  if (!entries) return [];
  return Object.keys(entries).map((key) => ({ key, label: labelFor(set, key, lang) }));
}

// ── matching: what a vet wrote → a key, or null ───────────────────────────────

// Each set's own words, so "control" finds `checkup` and "urgencia" finds `emergency`. Only unambiguous words go in:
// where two codes could both be meant, neither is listed and the vet is asked.
const ALIASES = {
  species: {
    dog: ["perro", "perra", "canino", "can", "dog", "canine"],
    cat: ["gato", "gata", "felino", "fel", "cat", "feline"],
    bird: ["ave", "pajaro", "loro", "canario", "bird", "parrot"],
    horse: ["caballo", "yegua", "equino", "horse", "equine"],
    reptile: ["reptil", "tortuga", "iguana", "reptile", "turtle", "lizard", "snake", "serpiente"],
    small_mammal: ["conejo", "hamster", "cobayo", "cobaya", "huron", "chinchilla", "rabbit", "guinea pig", "ferret"],
    fish: ["pez", "peces", "fish"],
  },
  visit_type: {
    checkup: ["control", "chequeo", "revision", "checkup", "check up", "routine", "control anual"],
    vaccination: ["vacunacion", "vacuna", "vaccination", "refuerzo", "booster"],
    illness: ["enfermedad", "consulta clinica", "illness", "sick"],
    injury: ["lesion", "herida", "fractura", "injury", "trauma", "traumatismo"],
    surgery: ["cirugia", "quirurgico", "surgery", "castracion", "esterilizacion", "ovariohisterectomia"],
    dental: ["odontologia", "dental", "limpieza dental", "tartaro"],
    follow_up: ["seguimiento", "control post", "follow up", "recheck"],
    emergency: ["urgencia", "emergencia", "emergency", "guardia"],
    euthanasia: ["eutanasia", "euthanasia"],
  },
  body_system: {
    skin: ["piel", "dermatitis", "dermatologico", "skin", "alergia cutanea", "pioderma"],
    ears: ["oido", "oidos", "otitis", "ear", "ears"],
    eyes: ["ojo", "ojos", "conjuntivitis", "eye", "eyes", "ocular"],
    teeth: ["diente", "dientes", "dental", "tartaro", "gingivitis", "teeth"],
    digestive: ["digestivo", "gastritis", "gastroenteritis", "diarrea", "vomitos", "digestive", "intestinal"],
    urinary: ["urinario", "cistitis", "vejiga", "urinary", "bladder"],
    kidney: ["renal", "rinon", "rinones", "kidney", "insuficiencia renal"],
    heart: ["cardiaco", "corazon", "cardiopatia", "soplo", "heart", "cardiac"],
    respiratory: ["respiratorio", "neumonia", "tos", "bronquitis", "respiratory", "cough"],
    joints: ["articular", "artrosis", "artritis", "displasia", "cojera", "joints", "arthritis"],
    nervous: ["neurologico", "convulsiones", "epilepsia", "nervous", "seizures"],
    endocrine: ["hormonal", "endocrino", "diabetes", "cushing", "hipotiroidismo", "endocrine", "thyroid"],
    reproductive: ["reproductivo", "piometra", "prostata", "gestacion", "reproductive", "pyometra"],
    blood: ["anemia", "hematologico", "plaquetas", "blood", "anaemia"],
    cancer: ["cancer", "tumor", "neoplasia", "oncologico", "carcinoma", "linfoma", "mastocitoma"],
    behaviour: ["conducta", "comportamiento", "ansiedad", "behaviour", "behavior", "anxiety"],
    parasites: ["parasitos", "garrapatas", "pulgas", "sarna", "parasites", "ticks", "fleas", "mange"],
  },
  allergen_kind: {
    food: ["alimento", "comida", "pollo", "food", "chicken", "beef", "carne"],
    medication: ["medicamento", "antibiotico", "medication", "drug", "penicilina"],
    environment: ["ambiente", "polen", "acaros", "environment", "pollen", "dust"],
    flea: ["pulga", "pulgas", "flea", "fleas", "dapp"],
    contact: ["contacto", "contact", "shampoo", "champu"],
  },
  allergy_severity: {
    mild: ["leve", "mild", "baja"],
    moderate: ["moderada", "moderado", "moderate", "media"],
    severe: ["grave", "severa", "severo", "severe", "alta"],
    anaphylactic: ["anafilactica", "anafilaxia", "anaphylactic", "anaphylaxis"],
  },
  preventive_kind: {
    deworming: ["desparasitacion", "desparasitante", "antiparasitario interno", "deworming", "dewormer", "lombrices"],
    flea_tick: ["pulgas", "garrapatas", "antipulgas", "flea", "tick", "pipeta", "collar antipulgas"],
    heartworm: ["dirofilaria", "gusano del corazon", "heartworm"],
  },
  med_frequency: {
    once: ["una vez", "dosis unica", "once", "single dose", "monodosis"],
    once_daily: ["una vez por dia", "1 vez por dia", "cada 24 horas", "cada 24 hs", "sid", "once a day", "daily"],
    twice_daily: ["dos veces por dia", "2 veces por dia", "bid", "twice a day"],
    three_times_daily: ["tres veces por dia", "3 veces por dia", "tid", "three times a day"],
    every_8h: ["cada 8 horas", "cada 8 hs", "every 8 hours", "c 8 hs"],
    every_12h: ["cada 12 horas", "cada 12 hs", "every 12 hours", "c 12 hs"],
    weekly: ["semanal", "una vez por semana", "weekly"],
    fortnightly: ["cada dos semanas", "cada 15 dias", "quincenal", "fortnightly"],
    monthly: ["mensual", "una vez por mes", "cada 30 dias", "monthly"],
    quarterly: ["cada tres meses", "cada 3 meses", "trimestral", "quarterly"],
    as_needed: ["segun necesidad", "a demanda", "si es necesario", "prn", "as needed"],
  },
};

/** The one key whose words appear in `value`, or null when none or more than one does. */
function matchIn(set, value) {
  const text = strip(value);
  if (!text) return null;
  const table = ALIASES[set] ?? {};
  const hits = [];
  for (const [key, words] of Object.entries(table)) {
    for (const word of words) {
      // Whole words only, so "control" does not match inside another word and "ar" is not found in "artrosis".
      if (new RegExp(`(^| )${word}( |$)`).test(text)) {
        hits.push(key);
        break;
      }
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

/** dog | cat | … or null. Never defaults to dog: an unknown species is left for the vet. */
export const matchSpecies = (value) => matchIn("species", value);
export const matchVisitType = (value) => matchIn("visit_type", value);
export const matchAllergenKind = (value) => matchIn("allergen_kind", value);
export const matchAllergySeverity = (value) => matchIn("allergy_severity", value);
export const matchPreventiveKind = (value) => matchIn("preventive_kind", value);
export const matchMedFrequency = (value) => matchIn("med_frequency", value);

/** Every body system named in a diagnosis, longest-first so "insuficiencia renal" beats nothing. May be []. */
export function matchBodySystems(value) {
  const text = strip(value);
  if (!text) return [];
  const found = [];
  for (const [key, words] of Object.entries(ALIASES.body_system)) {
    if (words.some((word) => new RegExp(`(^| )${word}( |$)`).test(text))) found.push(key);
  }
  return found;
}

/**
 * The vaccine a written name means, or null when it is not one we know or could be two of them.
 * `species` narrows it, so "triple" on a cat is the feline one and on a dog is nothing we are sure of.
 */
export function matchVaccine(value, species = null) {
  const text = strip(value);
  if (!text) return null;
  const pool = species ? VACCINES.filter((v) => v.species.includes(species)) : VACCINES;
  const hits = pool.filter((v) =>
    v.aliases.some((alias) => new RegExp(`(^| )${strip(alias)}( |$)`).test(text)),
  );
  if (hits.length === 1) return hits[0].key;
  // "antirrábica + quíntuple" on one line is two doses, not one: the importer splits the line, it does not choose.
  return null;
}

/** What a vaccine key protects against, for a required-dose check that should not compare names. */
export function diseasesCovered(vaccineKey) {
  return VACCINES.find((v) => v.key === vaccineKey)?.covers ?? [];
}

/** true when any of these vaccine keys covers that disease. The question a daycare should be asking. */
export function coversDisease(vaccineKeys, disease) {
  const keys = Array.isArray(vaccineKeys) ? vaccineKeys : [vaccineKeys];
  return keys.some((key) => diseasesCovered(key).includes(disease));
}

// ── suggesting: what a vet probably meant, when they did not spell it our way ──
//
// WHY A SECOND LAYER. `match*` above is strict on purpose: it writes a code into a medical record, so it must never
// guess. But a vet types "antirravica" or searches "rabica", and a strict matcher answers nothing, which reads as
// "this pet has no rabies dose". So near spellings get their own layer with a different contract:
//
//   match*   → a key, or null. Safe to store. Never approximate.
//   suggest* → { key, alias, distance } or null. NEVER stored on its own. Two uses only:
//              (a) a search box, where showing the wrong result costs nothing and the person sees it;
//              (b) a "¿Quisiste decir Antirrábica?" prompt that the vet accepts before anything is written.
//
// A suggestion is deliberately conservative: one edit per short word, two for a long one, and nothing at all for a
// word of four letters or fewer ("ar", "v5", "kc" — one typo there is a different vaccine). When two keys are equally
// close, neither is suggested.

/** Levenshtein distance, bailing out as soon as it is past `cap` so a long word is cheap to reject. */
function editDistance(a, b, cap) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      if (row[j] < best) best = row[j];
    }
    if (best > cap) return cap + 1;
    prev = row;
  }
  return prev[b.length];
}

/** How wrong a word of this length may be before we stop guessing. Three letters or fewer: not at all. */
function budgetFor(alias) {
  // "v5"/"v6", "ar", "kc", "bid"/"tid"/"sid" are one edit from each other and mean different things, so a short code
  // is matched exactly or not at all.
  if (alias.length <= 3) return 0;
  if (alias.length <= 7) return 1;
  return 2;
}

/** The smallest distance between `alias` and any same-length window of words in `tokens`, or null when too far. */
function closenessTo(alias, tokens) {
  const budget = budgetFor(alias);
  if (budget === 0) return null;
  const width = alias.split(" ").length;
  let best = null;
  for (let i = 0; i + width <= tokens.length; i += 1) {
    const window = tokens.slice(i, i + width).join(" ");
    const d = editDistance(window, alias, budget);
    if (d <= budget && (best === null || d < best)) best = d;
  }
  return best;
}

/** Pick the single closest key from [{ key, aliases }], or null when nothing is close or two tie. */
function closestKey(entries, value) {
  const tokens = strip(value).split(" ").filter(Boolean);
  if (!tokens.length) return null;
  let best = null;
  let tied = false;
  for (const entry of entries) {
    for (const rawAlias of entry.aliases) {
      const alias = strip(rawAlias);
      const d = closenessTo(alias, tokens);
      if (d === null) continue;
      if (best === null || d < best.distance) {
        best = { key: entry.key, alias, distance: d };
        tied = false;
      } else if (d === best.distance && entry.key !== best.key) {
        tied = true;
      }
    }
  }
  if (!best || tied) return null;
  return best;
}

/**
 * The key a near spelling probably means, for a search box or a "did you mean?" prompt.
 * Returns null when `match*` already answers, so a caller does `match*(v) ?? suggest(set, v)?.key` without double work.
 */
export function suggestIn(set, value) {
  if (matchIn(set, value)) return null;
  const table = ALIASES[set];
  if (!table) return null;
  const entries = Object.entries(table).map(([key, aliases]) => ({ key, aliases }));
  return closestKey(entries, value);
}

/** Same contract as `suggestIn`, for the vaccine table. `species` narrows it exactly as `matchVaccine` does. */
export function suggestVaccine(value, species = null) {
  if (matchVaccine(value, species)) return null;
  const pool = species ? VACCINES.filter((v) => v.species.includes(species)) : VACCINES;
  return closestKey(pool, value);
}
