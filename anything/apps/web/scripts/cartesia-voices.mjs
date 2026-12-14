// Pick a voice for PawPi: lists Cartesia's voices for one language, Argentine ones first, with a preview link.
//
//   CARTESIA_API_KEY=<the key> node scripts/cartesia-voices.mjs [language] [search]
//   CARTESIA_API_KEY=<the key> node scripts/cartesia-voices.mjs es          # every Spanish voice
//   CARTESIA_API_KEY=<the key> node scripts/cartesia-voices.mjs es-AR       # one locale
//   CARTESIA_API_KEY=<the key> node scripts/cartesia-voices.mjs en warm     # search by name or description
//
// Copy the id of the one you want into CARTESIA_VOICE_ID_ES (the app's Spanish voice),
// CARTESIA_VOICE_ID_EN (English) or CARTESIA_VOICE_ID_BUSINESS (the business panel's own voice).
// Read-only: it lists voices and nothing else. The key is read from the environment and never printed.
//
// API: GET https://api.cartesia.ai/voices (https://docs.cartesia.ai/2026-03-01/api-reference/voices/list.md)

const API_KEY = process.env.CARTESIA_API_KEY;
const [language = "es", query = ""] = process.argv.slice(2);

if (!API_KEY) {
  console.error("CARTESIA_API_KEY is not set. Put the key in the environment, then run: node scripts/cartesia-voices.mjs es");
  process.exit(1);
}

const headers = { authorization: `Bearer ${API_KEY}`, "cartesia-version": "2026-03-01" };

async function page(startingAfter) {
  const url = new URL("https://api.cartesia.ai/voices");
  url.searchParams.set("language", language);
  url.searchParams.set("limit", "100");
  url.searchParams.append("expand[]", "preview_file_url");
  if (query) url.searchParams.set("q", query);
  if (startingAfter) url.searchParams.set("starting_after", startingAfter);
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Cartesia answered ${res.status}`);
  return res.json();
}

const voices = [];
let cursor = null;
do {
  const answer = await page(cursor);
  voices.push(...(answer.data ?? []));
  cursor = answer.has_more ? answer.next_page : null;
} while (cursor);

// Argentina first (PawPi speaks Argentine Spanish), then the rest of Latin America, then everything else.
const rank = (v) => {
  const where = `${v.country ?? ""} ${v.accent ?? ""} ${(v.locales ?? []).join(" ")}`.toLowerCase();
  if (/\bar\b|argentin|rioplatense/.test(where)) return 0;
  if (/\bmx\b|\bcl\b|\buy\b|\bco\b|latin|american/.test(where)) return 1;
  return 2;
};

voices.sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));

console.log(`${voices.length} voice(s) for "${language}"${query ? ` matching "${query}"` : ""}, Argentine first:\n`);
for (const v of voices) {
  const where = [v.country, v.accent].filter(Boolean).join(", ");
  console.log(`${v.id}  ${v.name}${where ? ` (${where})` : ""}${v.gender ? ` · ${v.gender}` : ""}`);
  if (v.description) console.log(`    ${v.description}`);
  if (v.preview_file_url) console.log(`    listen: ${v.preview_file_url}`);
}
