// What a Smart Entry proposal can contain: the item types, their fields, what each type needs before it can be saved, and the
// strict tool schema that is the model's ONLY way to answer.

export const ITEM_TYPES = Object.freeze([
  "vaccination",
  "medication",
  "preventive_treatment",
  "vet_appointment",
  "weight",
  "health_log",
  "routine",
  "reminder",
  "allergy",
  "condition",
  "vet_note",
  // A heat ("Luna empezó el celo hoy"). Create only — never how a cycle already logged gets corrected; that stays a
  // manual edit in Historia clínica (Tats: no editing history by voice). normalize.js drops it as unsupported for a
  // pet it is not eligible for (not female, not a dog or cat).
  "reproductive_cycle",
  // The owner asks what PawPi can do or how to start ("¿qué podés hacer?"). Never saved: normalize.js turns it into an
  // unsupported item with reason "help", and the app answers with what it can do for that pet.
  "help",
  // The owner asks which vaccines the pet needs, which are mandatory or due ("¿qué vacunas le tengo que dar?"). Never saved:
  // the app answers from the Argentina checklist and what is on the pet's file (reason "vaccines").
  "vaccine_question",
  // The owner is LOOKING for something (a vet near them, a free slot, a walker, a product in stock), not recording it. Never
  // saved: normalize.js turns it into an unsupported item with reason "search" that the app offers to run.
  "search",
  "unsupported",
]);

export const CONFIDENCE = Object.freeze(["high", "medium", "low"]);

export const LOG_KINDS = Object.freeze(["food", "walk", "poo", "pee", "vomit", "wellness"]);
export const ROUTINE_KINDS = Object.freeze(["feeding", "walk", "medication"]);
export const USUALS = Object.freeze(["usual", "changed"]);
export const APPETITES = Object.freeze(["low", "normal", "high"]);
export const SEARCH_KINDS = Object.freeze(["product", "service"]);
export const CARE_TYPES = Object.freeze(["vaccine", "flea_tick", "deworming", "heartworm", "medication", "other"]);
export const TREATMENT_TYPES = Object.freeze(["flea_tick", "deworming", "heartworm", "other"]);
// What a Medical Care routine can repeat. "once" (a single reminder on its day) is accepted too, see normalize.js.
export const REPEATS = Object.freeze(["daily", "weekly", "biweekly", "monthly", "every_3_months", "every_6_months", "yearly"]);
export const REPEAT_MONTHS = Object.freeze({ monthly: 1, every_3_months: 3, every_6_months: 6, yearly: 12 });
// The longest period one spoken sentence may log day by day, and the longest course of treatment.
export const MAX_PERIOD_DAYS = 31;
export const MAX_COURSE_DAYS = 365;
export const MONTHS_REPEAT = Object.freeze({ 1: "monthly", 3: "every_3_months", 6: "every_6_months", 12: "yearly" });

// Fields the model may fill, per type. Anything else it sends is dropped.
export const TYPE_FIELDS = Object.freeze({
  // next_due / repeat on a record only feed the suggested reminder (and, for a vaccine, expires_on).
  vaccination: ["name", "date_given", "expires_on", "clinic_name", "notes", "next_due", "repeat"],
  medication: ["name", "dose", "frequency", "prescribed_by", "start_date", "notes", "repeat", "times", "course_days"],
  preventive_treatment: ["product_name", "treatment_type", "last_given", "next_due", "frequency", "notes", "repeat"],
  vet_appointment: ["title", "appointment_date", "appointment_time", "clinic", "veterinarian", "reason", "notes"],
  weight: ["weight", "weight_unit", "date", "notes"],
  // end_date: the same log on every day from `date` to `end_date` ("we walked 30 minutes every morning this week").
  // usual: usual | changed — the trackers' "Same as usual / Something changed", for any kind of log.
  // appetite (food): low | normal | high. "Tampoco come mucho" is food with appetite low (the trackers' "something changed").
  health_log: ["log_kind", "date", "end_date", "time", "notes", "duration_minutes", "distance_km", "episodes", "food_name", "amount", "appetite", "usual"],
  // course_days: a course with a length ("for 7 days"); the server turns it into the reminder's end_date.
  routine: ["routine_kind", "times", "name", "dose", "notes", "course_days"],
  reminder: ["title", "care_type", "next_due", "repeat", "times", "course_days"],
  allergy: ["allergen", "severity", "reaction", "diagnosed_date", "notes"],
  condition: ["condition", "status", "diagnosed_date", "notes"],
  vet_note: ["note", "note_date", "vet_name"],
  reproductive_cycle: ["start_date", "notes"],
  // query: the search in the owner's own words ("vets near me", "peluquería el sábado").
  // search_kind: product (something to buy: food, a toy, a flea pipette) | service (a vet, groomer, walker, place).
  search: ["query", "search_kind"],
  help: [],
  vaccine_question: [],
  unsupported: [],
});

/** The fields a type still needs when the owner did not say them (an item with any of these cannot be saved yet). */
export function requiredFields(type, fields) {
  switch (type) {
    case "vaccination":
      return ["name", "date_given"];
    case "medication":
      return ["name"];
    case "preventive_treatment":
      return ["product_name", "last_given"];
    case "vet_appointment":
      return ["appointment_date", "appointment_time"];
    case "weight":
      return ["weight", "weight_unit"];
    case "health_log":
      return ["log_kind"];
    case "routine":
      return fields.routine_kind === "medication" ? ["routine_kind", "times", "name"] : ["routine_kind", "times"];
    case "reminder":
      return fields.care_type === "medication" ? ["title", "next_due", "repeat", "times"] : ["title", "next_due", "repeat"];
    case "allergy":
      return ["allergen"];
    case "condition":
      return ["condition"];
    case "vet_note":
      return ["note", "note_date"];
    case "reproductive_cycle":
      return ["start_date"];
    default:
      return [];
  }
}

const FIELD_KEYS = [...new Set(Object.values(TYPE_FIELDS).flat())];

// Strict tool use (grammar-constrained output): every object closes its properties and requires all of them, and there are no
// optional or union-typed parameters (the API limits both). So a field the owner did not say is simply absent from `fields`,
// and "no question" is an empty string.
const closed = (properties) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

export const PROPOSE_TOOL = Object.freeze({
  name: "propose_records",
  description:
    "Propose the pet records and reminders found in the owner's text. Nothing is saved: the owner reviews every item first.",
  strict: true,
  input_schema: closed({
    items: {
      type: "array",
      items: closed({
        type: { type: "string", enum: [...ITEM_TYPES] },
        pet: {
          type: "string",
          description: "The name of the pet this item is about, exactly as listed. Empty if you cannot tell which pet.",
        },
        source_quote: { type: "string", description: "The owner's exact words this item comes from." },
        confidence: { type: "string", enum: [...CONFIDENCE] },
        fields: {
          type: "array",
          description: "Only the fields the owner actually said (plus resolved dates). Leave a field out if unsaid.",
          items: closed({
            key: { type: "string", enum: FIELD_KEYS },
            value: { type: "string" },
          }),
        },
        question: { type: "string", description: "One short question if something essential is missing or ambiguous, else empty." },
        // "days": which days of a period something happened on (see the prompt's rule 16).
        question_field: { type: "string", enum: ["", ...FIELD_KEYS, "days"] },
      }),
    },
  }),
});
