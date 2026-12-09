// searchIntent — one place that reads what an owner typed OR SAID in the Services search bar and says
// what they are looking for. Voice (the mic in the search bar) arrives here as plain text, so typing
// and talking search exactly the same way.
//
//   "walker free Monday 9am near me"       → { kind: "availability", date, to, part, time, category, nearMe }
//   "shop that sells collars near me"      → { kind: "product", query, product: { kind, species, brand, terms, nearMe } }
//   "dog food in stock now" / "alimento para gatos cerca"
//                                          → { kind: "product", … }
//   "vets near me" / "paseadores abiertos ahora"
//                                          → { kind: "business", category, nearMe, openNow }
//   "Happy Paws"                           → null (an ordinary name search, unchanged)
//
// Pure and offline: no network, no AI call, no cost on every keystroke. EN + ES.
//
// Order: a DAY or CLOCK TIME wins (availability), then a PRODUCT ask, then a business TYPE. This is
// the seam for later readers (agents, public search): they get the same structured intent.

import { normalizeText, parseAvailabilityQuery } from "./availabilityQuery";

// PRODUCT_PARSER — the "products in stock" search owns the real parser (utils/productQuery.js,
// parseProductQuery(text) → null | { kind, species, brand, terms, nearMe }). Until it ships in this
// build, this small built-in reader returns the same shape. Swap it for the real one here, in one line.
const parseProductQuery = builtinProductQuery;

/** Where a product ask is shown (the products-in-stock screen reads `q` itself). */
export const PRODUCT_SEARCH_PATH = "/shop-search";
// false until that screen ships in this build: product asks then show nearby shops instead.
export const PRODUCT_SEARCH_READY = false;

const PRODUCT_KINDS = [
  ["food", ["food", "kibble", "pienso", "alimento", "alimentos", "comida", "balanceado", "croquetas"]],
  ["treats", ["treat", "treats", "snack", "snacks", "premio", "premios", "golosina", "golosinas"]],
  ["toys", ["toy", "toys", "ball", "balls", "juguete", "juguetes", "pelota", "pelotas"]],
  ["meds", ["medicine", "medication", "meds", "flea", "tick", "dewormer", "antiparasitic", "medicamento", "medicamentos", "remedio", "pipeta", "pipetas", "antipulgas", "desparasitario"]],
  ["hygiene", ["shampoo", "shampu", "champu", "wipes", "toallitas", "poop bags", "bolsitas", "cepillo", "brush"]],
  ["litter", ["litter", "cat litter", "arena", "piedritas", "arena sanitaria"]],
  ["accessories", ["collar", "collars", "colar", "colars", "leash", "leashes", "lead", "harness", "harnesses", "correa", "correas", "pechera", "pecheras", "arnes", "bowl", "bowls", "comedero", "bebedero", "carrier", "transportadora", "jaula", "chapita", "placa"]],
  ["beds", ["bed", "beds", "cama", "camas", "cucha", "cuchas", "colchoneta"]],
];

// "sells", "in stock", "where can I buy": a product ask even when the product word is unknown.
const SELL_WORDS = [
  "sells", "sell", "selling", "that sells", "that sell", "in stock", "stock", "available now", "where can i buy",
  "where to buy", "buy", "venda", "vendan", "vende", "venden", "que vende", "que venda", "donde comprar",
  "comprar", "hay stock", "en stock", "con stock", "disponible ahora",
];

// "now", "with availability": a stock ask (the products screen shows in-stock items only), not a product name.
const STOCK_NOISE = [
  "with availability", "availability", "available", "right now", "now", "today", "disponible", "disponibles",
  "disponibilidad", "con disponibilidad", "ahora", "ya", "hoy",
];

const SPECIES_WORDS = [
  ["dog", ["dog", "dogs", "puppy", "puppies", "perro", "perros", "perra", "cachorro", "cachorros"]],
  ["cat", ["cat", "cats", "kitten", "kittens", "gato", "gatos", "gata", "gatito", "gatitos"]],
];

// Business types the Services taxonomy knows, beyond the bookable ones in availabilityQuery.
const BUSINESS_WORDS = [
  ["telehealth", ["telehealth", "telemedicine", "online vet", "vet online", "telemedicina", "teleconsulta"]],
  ["vet", ["vet", "vets", "veterinarian", "veterinarians", "veterinary", "veterinario", "veterinarios", "veterinaria", "veterinarias", "clinic", "clinics", "clinica", "clinicas", "emergency vet", "guardia veterinaria"]],
  ["grooming", ["groomer", "groomers", "grooming", "peluqueria", "peluquerias", "peluquero", "peluqueros", "estetica canina"]],
  ["walking", ["walker", "walkers", "dog walker", "dog walkers", "paseador", "paseadores", "paseadora"]],
  ["daycare", ["daycare", "day care", "guarderia", "guarderias", "hotel canino", "pet hotel", "boarding"]],
  ["sitting", ["sitter", "sitters", "pet sitter", "pet sitting", "cuidador", "cuidadores", "cuidadora", "niñera"]],
  ["training", ["trainer", "trainers", "training", "adiestrador", "adiestradores", "adiestramiento", "educador canino"]],
  ["shop", ["pet shop", "pet shops", "pet store", "pet stores", "shop", "shops", "store", "stores", "tienda", "tiendas", "veterinaria y pet shop", "forrajeria", "forrajerias", "petshop"]],
  ["adoption", ["adoption", "adopt", "shelter", "rescue", "adopcion", "adoptar", "refugio", "protectora"]],
  ["transport", ["pet taxi", "pet transport", "transporte", "traslado", "taxi para mascotas"]],
  ["insurance", ["insurance", "pet insurance", "seguro", "seguros"]],
];

const NEAR_WORDS = [
  "near me", "nearby", "close to me", "close by", "around me", "around here", "near", "cerca de mi", "cerca mio",
  "cerca mia", "cerca de casa", "cercanos", "cercanas", "cercano", "cercana", "cerca", "por aca", "por aqui",
];

const OPEN_NOW_WORDS = ["open now", "open right now", "open today", "abierto ahora", "abiertos ahora", "abierta ahora", "abiertas ahora", "abierto", "abiertos", "open"];

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The longest phrase found as whole words; [phrase, textWithoutIt] or [null, text]. */
function take(text, phrases) {
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  for (const p of sorted) {
    const re = new RegExp(` ${escapeRe(p)} `);
    if (re.test(text)) return [p, text.replace(re, " ")];
  }
  return [null, text];
}

function takeFrom(text, table) {
  for (const [key, words] of table) {
    const [found, rest] = take(text, words);
    if (found) return [key, rest];
  }
  return [null, text];
}

// Words that carry no meaning for search ("I'm looking for a…", "busco una…").
const FILLER = [
  "i m looking for", "im looking for", "i am looking for", "looking for", "i need", "i want", "find me", "find", "search",
  "show me", "is there", "are there", "any", "a", "an", "the", "some", "for my", "for", "my", "with", "that", "which", "who",
  "where", "please", "busco", "buscar", "necesito", "quiero", "hay", "algun", "alguna", "algunos", "un", "una", "unos",
  "unas", "el", "la", "los", "las", "para mi", "para", "mi", "con", "que", "donde", "de", "del", "por favor", "to", "me",
];

/** What is left once every known word is gone: the product or business name to search for. */
function leftover(text) {
  let t = text;
  for (const w of [...FILLER].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(` ${escapeRe(w)}(?= )`, "g");
    t = t.replace(re, " ");
  }
  return t.replace(/\s+/g, " ").trim();
}

/**
 * Built-in product reader (see PRODUCT_PARSER above). Same contract as utils/productQuery.js:
 * null when the text is not a product ask, or names a day (an availability ask wins).
 */
export function builtinProductQuery(text) {
  let t = normalizeText(text);
  if (t.trim().length < 3) return null;
  const [sell, afterSell] = take(t, SELL_WORDS);
  t = afterSell;
  const [species, afterSpecies] = takeFrom(t, SPECIES_WORDS);
  t = afterSpecies;
  const [kind, afterKind] = takeFrom(t, PRODUCT_KINDS);
  if (!kind && !sell) return null;
  t = afterKind;
  const [near, afterNear] = take(t, NEAR_WORDS);
  t = afterNear;
  for (let found = true; found; ) [found, t] = take(t, STOCK_NOISE);
  // "shop that sells collars": the shop is where, not what.
  t = takeFrom(t, BUSINESS_WORDS.filter(([k]) => k === "shop"))[1];
  [, t] = take(t, OPEN_NOW_WORDS);
  const original = normalizeText(text);
  const kindWord = kind ? PRODUCT_KINDS.find(([k]) => k === kind)[1].find((w) => original.includes(` ${w} `)) : null;
  const terms = leftover(t) || kindWord || "";
  if (!kind && !terms) return null;
  return { kind, species, brand: null, terms, nearMe: Boolean(near) };
}

/**
 * @param {string} text  what the owner typed or said
 * @param {Date}  [now]
 * @returns {null
 *   | { kind: "availability", date, to, part, time, category, nearMe }
 *   | { kind: "product", query: string, product: { kind, species, brand, terms, nearMe } }
 *   | { kind: "business", category: string|null, nearMe: boolean, openNow: boolean, terms: string }}
 */
export function parseSearchIntent(text, now = new Date()) {
  const raw = String(text ?? "").trim();
  if (raw.length < 3) return null;

  const availability = parseAvailabilityQuery(raw, now);
  if (availability) return { kind: "availability", ...availability };

  let t = normalizeText(raw);
  // A bookable business TYPE without a day is a business ask, even if it says "dog": "dog walker near me".
  const [category, afterCat] = takeFrom(t, BUSINESS_WORDS);

  const product = category && category !== "shop" ? null : parseProductQuery(raw);
  if (product) return { kind: "product", query: raw, product };

  t = afterCat;
  const [near, afterNear] = take(t, NEAR_WORDS);
  t = afterNear;
  const [open, afterOpen] = take(t, OPEN_NOW_WORDS);
  t = afterOpen;
  if (!category && !near && !open) return null;
  return { kind: "business", category, nearMe: Boolean(near), openNow: Boolean(open), terms: leftover(t) };
}
