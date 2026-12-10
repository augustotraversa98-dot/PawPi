// voiceRoute — where one spoken sentence on the Voice tab goes: the SEARCH (Services discover, which reads the same
// text with utils/searchIntent) or QUICK ADD (logs, meals, reminders, vet visits; Claude proposes them at Review).
//
//   "vets near me", "grooming on Saturday", "turnos disponibles mañana", "dog food in stock"   → search
//   "Rex ate 200 g at 8", "remind me his pill every 12 hours", "le dimos la vacuna"             → log
//
// Pure and offline: no network, no AI call and no cost per take, and nothing is sent anywhere it was not before (the voice
// consent says the words reach the AI only when the owner taps Review). When it is not sure it says "log": Quick add's
// Review then lets Claude spot a search there too and offers it (smart-entry "search" items).
//
// Order: a clear search word ("find", "near me", "available", "busco", "cerca", "disponible") wins; then anything that
// sounds like a record (a pet's name, "ate", "weighs", "remind", "comió", "le di", "recordame") is a log; then whatever
// utils/searchIntent understands as a search is one; everything else is a log.

import { normalizeText } from "./availabilityQuery";
import { parseSearchIntent } from "./searchIntent";

const SEARCH_WORDS = [
  "find", "search", "looking for", "look for", "near me", "nearby", "near", "close to me", "around me", "available",
  "availability", "open now", "open today", "where", "in stock", "sells", "sell", "where can i buy",
  "busco", "buscar", "buscame", "buscá", "encontrar", "encontrame", "cerca", "disponible", "disponibles", "disponibilidad",
  "libre", "libres", "abierto", "abiertos", "abierta", "abiertas", "donde", "en stock", "hay stock", "vende", "venden",
  "comprar",
].map((w) => normalizeText(w).trim());

const LOG_WORDS = [
  // EN
  "ate", "eaten", "drank", "fed", "walked", "pooped", "peed", "poop", "pee", "vomited", "threw up", "puked", "weighs",
  "weighed", "kg", "kilos", "lbs", "pounds", "mg", "ml", "gave", "given", "took", "vaccinated", "dose", "pill", "pills",
  "remind", "reminder", "reminders", "every day", "every morning", "every night", "has", "had", "got", "we have",
  "i have", "went to", "we went", "today he", "today she",
  // ES
  "comio", "comieron", "tomo", "tomaron", "bebio", "paseamos", "salimos", "hizo caca", "hizo pis", "vomito", "vomitaron",
  "pesa", "peso", "le di", "le dimos", "le dieron", "le pusieron", "le puse", "vacunado", "vacunada", "vacunamos",
  "pastilla", "pastillas", "dosis", "recordame", "recordarme", "recordatorio", "avisame", "todos los dias", "cada dia",
  "tiene", "tenemos", "tengo", "tuvo", "fue al", "fue a la", "fuimos al", "fuimos a la",
].map((w) => normalizeText(w).trim());

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const says = (text, words) => words.some((w) => w && new RegExp(` ${escapeRe(w)} `).test(text));

/**
 * @param {string} text   what the owner said
 * @param {{ petNames?: string[], now?: Date }} [opts]
 * @returns {{ to: "search", intent: object|null } | { to: "log" }}
 */
export function routeSpoken(text, { petNames = [], now = new Date() } = {}) {
  const raw = String(text ?? "").trim();
  if (!raw) return { to: "log" };
  const t = normalizeText(raw);
  const intent = parseSearchIntent(raw, now);
  if (says(t, SEARCH_WORDS) && intent) return { to: "search", intent };
  const names = petNames.map((n) => normalizeText(n).trim()).filter((n) => n.length >= 2);
  if (says(t, LOG_WORDS) || says(t, names)) return { to: "log" };
  if (intent) return { to: "search", intent };
  return { to: "log" };
}

/** Where a spoken search opens: the full Services search, which runs the same words through utils/searchIntent. */
export function searchRoute(text) {
  return { pathname: "/service/discover", params: { q: String(text ?? "").trim().slice(0, 200), all: "1" } };
}
