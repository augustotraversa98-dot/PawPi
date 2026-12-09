// productQuery — understands a typed or spoken product ask like
//   "dog food in stock near me"
//   "Royal Canin for my cat nearby"
//   "¿dónde hay arena para gatos cerca?"
// and turns it into the product search filter: { kind, species, brand, terms, nearMe }.
//
// Pure and offline on purpose (same as utils/availabilityQuery.js): it runs on every submit, costs nothing and needs
// no network or AI call. EN + ES. The server (GET /api/shop/products/search) does the matching; kind keys are the
// ones in anything/apps/web/src/lib/productKinds.js (a web test keeps the two lists equal).
//
// Returns null when the text is not a product ask (no product kind, no known brand and no "in stock / where to buy"
// wording), or when it names a day ("free on Saturday" is an appointment ask, not a product one).

// Whole-word phrases people say for each product kind (accent-free, lower-case).
export const PRODUCT_KIND_WORDS = [
  ["food", ["dog food", "cat food", "pet food", "food", "kibble", "wet food", "dry food", "alimento", "alimentos", "comida", "croquetas", "pienso", "balanceado", "lata", "latas", "pate"]],
  ["treats", ["treat", "treats", "snack", "snacks", "premio", "premios", "golosina", "golosinas", "hueso", "huesos", "chew", "chews"]],
  ["toys", ["toy", "toys", "juguete", "juguetes", "pelota", "pelotas", "ball", "balls", "peluche", "mordedor"]],
  ["health", ["flea", "fleas", "tick", "ticks", "pulgas", "garrapatas", "antipulgas", "pipeta", "pipetas", "dewormer", "desparasitante", "vitamins", "vitaminas", "supplement", "supplements", "suplemento", "suplementos", "medicine", "medication", "medicamento", "medicamentos", "remedio"]],
  ["hygiene", ["shampoo", "champu", "brush", "cepillo", "wipes", "toallitas", "hygiene", "higiene"]],
  ["litter", ["cat litter", "litter", "arena", "arena sanitaria", "piedritas", "piedras sanitarias"]],
  ["accessories", ["collar", "collars", "leash", "leashes", "correa", "correas", "harness", "arnes", "pechera", "bowl", "bowls", "comedero", "bebedero", "carrier", "transportadora", "accessories", "accesorios"]],
  ["beds", ["bed", "beds", "cama", "camas", "cucha", "cuchas", "colchoneta", "manta", "blanket", "cushion"]],
  ["clothing", ["coat", "coats", "abrigo", "abrigos", "ropa", "sweater", "buzo", "jacket", "campera", "raincoat", "impermeable"]],
];

export const PRODUCT_KIND_KEYS = PRODUCT_KIND_WORDS.map(([key]) => key);

// Species words → 0178 keys. Taken out of the text so "dog food" searches food for dogs.
const SPECIES_WORDS = [
  ["dog", ["dog", "dogs", "puppy", "puppies", "perro", "perros", "perra", "cachorro", "cachorros", "canino"]],
  ["cat", ["cat", "cats", "kitten", "kittens", "gato", "gatos", "gata", "gatito", "gatitos", "felino"]],
  ["bird", ["bird", "birds", "parrot", "ave", "aves", "pajaro", "pajaros", "loro"]],
  ["fish", ["fish", "pez", "peces", "aquarium", "acuario"]],
  ["small_mammal", ["rabbit", "rabbits", "hamster", "guinea pig", "conejo", "conejos", "cobayo", "cobayos"]],
  ["reptile", ["reptile", "reptiles", "reptil", "turtle", "tortuga", "iguana"]],
  ["horse", ["horse", "horses", "caballo", "caballos"]],
];

// Brands common in PawPi's markets. Only used to fill `brand`; any other brand still matches as free text.
const BRANDS = [
  "royal canin", "pro plan", "purina", "dog chow", "cat chow", "excellent", "eukanuba", "hills", "hill s", "pedigree",
  "whiskas", "old prince", "vital can", "sieger", "agility", "nutrique", "advance", "acana", "orijen", "frontline",
  "bravecto", "nexgard", "simparica", "kongo", "kong", "biopet", "infinity", "voraz", "maintenance",
];

const STOCK_WORDS = [
  "in stock", "available now", "available", "who sells", "who has", "that sells", "that sell", "sells", "sell",
  "selling", "with availability", "availability", "que vende", "que venden", "vende", "venden", "con stock", "where can i buy", "where to buy", "buy", "en stock",
  "disponible", "disponibles", "hay stock", "donde hay", "donde compro", "donde comprar", "quien vende", "comprar",
];

const NEAR_WORDS = [
  "near me", "nearby", "close to me", "close by", "around me", "near", "cerca de mi", "cerca mio", "cerca mia",
  "cerca de casa", "cercanos", "cercanas", "cercano", "cercana", "cerca",
];

// A day in the text means an appointment ask ("free on Saturday"), handled by availabilityQuery.
const DAY_WORDS = [
  "today", "tomorrow", "tonight", "weekend", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
  "sunday", "hoy", "manana", "finde", "fin de semana", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado",
  "domingo",
];

// Filler that is not a product word, dropped from `terms`.
const FILLER = new Set([
  "a", "an", "the", "for", "of", "my", "me", "i", "to", "in", "on", "at", "with", "and", "or", "some", "any", "is", "are",
  "where", "can", "get", "find", "need", "want", "looking", "shop", "shops", "store", "stores", "stock", "now",
  "please", "pet", "pets", "el", "la", "los", "las", "un", "una", "de", "del", "para", "por", "con", "en", "y", "o",
  "mi", "mis", "que", "donde", "quiero", "necesito", "busco", "hay", "tienda", "tiendas", "venden", "vende", "mascota",
  "mascotas", "ahora", "algo", "puedo", "podes", "puede", "consigo", "conseguir", "could", "would", "like",
]);

/** lower-case, accents stripped (ñ kept), punctuation → spaces, padded for whole-word matching. */
function normalizeText(text) {
  return ` ${String(text ?? "")
    .toLowerCase()
    .replace(/ñ/g, "\u0000")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\u0000/g, "ñ")
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim()} `;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Remove the first whole-word occurrence of any phrase (longest first); returns [found, text]. */
function take(text, phrases) {
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  for (const p of sorted) {
    const re = new RegExp(` ${escapeRe(p)} `);
    if (re.test(text)) return [p, text.replace(re, " ")];
  }
  return [null, text];
}

/**
 * @param {string} text  what the person typed or said
 * @returns {null | { kind: string|null, species: string|null, brand: string|null, terms: string, nearMe: boolean }}
 */
export function parseProductQuery(text) {
  let t = normalizeText(text);
  if (t.trim().length < 3) return null;
  if (take(t, DAY_WORDS)[0]) return null;

  let found;
  let nearMe = false;
  [found, t] = take(t, NEAR_WORDS);
  if (found) nearMe = true;
  let stockAsk;
  [stockAsk, t] = take(t, STOCK_WORDS);

  let kind = null;
  for (const [key, words] of PRODUCT_KIND_WORDS) {
    [found, t] = take(t, words);
    if (found) {
      kind = key;
      break;
    }
  }
  // "dog food" / "cat litter" also name the species.
  let species = null;
  if (/^(dog|puppy) /.test(found ?? "")) species = "dog";
  if (/^cat /.test(found ?? "")) species = "cat";
  if (!species) {
    for (const [key, words] of SPECIES_WORDS) {
      [found, t] = take(t, words);
      if (found) {
        species = key;
        break;
      }
    }
  }

  let brand = null;
  [found, t] = take(t, BRANDS);
  if (found) brand = found === "hill s" ? "hills" : found;

  const terms = t
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !FILLER.has(w))
    .slice(0, 5)
    .join(" ");

  if (!kind && !brand && !(stockAsk && (terms || species))) return null;
  return { kind, species, brand, terms, nearMe };
}
