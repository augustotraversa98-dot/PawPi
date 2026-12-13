// PawPi Sites: the business's own brand colour. Leaf module: no imports.
//
// A business's site is THEIR public page, so its hero and main buttons may use their colour (provider_sites.brand_color,
// 0193). The PawPi frame keeps the PawPi palette, and the text drawn on the business colour is always PawPi cream or
// brown, whichever reads better (WCAG contrast), so a pale yellow or a dark navy both stay legible.

const CREAM = "#FFF7EF";
const BROWN = "#3B241B";

/** "#AbC", "abc123", "#AABBCC" → "#aabbcc"; anything else → null. */
export function normalizeHex(value) {
  if (typeof value !== "string") return null;
  let hex = value.trim().toLowerCase();
  if (hex.startsWith("#")) hex = hex.slice(1);
  if (/^[0-9a-f]{3}$/.test(hex)) hex = hex.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : null;
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The PawPi text colour (cream or brown) that reads best on this background. */
export function textOn(hex) {
  return contrastRatio(hex, CREAM) >= contrastRatio(hex, BROWN) ? CREAM : BROWN;
}

/** A soft tint of the colour over cream (amount 0..1 of the colour), for the hero band. */
export function tint(hex, amount = 0.16) {
  const [r1, g1, b1] = rgb(hex);
  const [r2, g2, b2] = rgb(CREAM);
  const mix = (a, b) => Math.round(b + (a - b) * amount).toString(16).padStart(2, "0");
  return `#${mix(r1, r2)}${mix(g1, g2)}${mix(b1, b2)}`;
}

// Colours that are not a brand: near-white, near-black and greys (low saturation).
function isNeutral(hex) {
  const [r, g, b] = rgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 40 || min > 225) return true;
  return max - min < 30;
}

/**
 * extractBrandColor(html) → "#rrggbb" | null. Reads the business's own website (no model call, no extra fetch):
 *   1. <meta name="theme-color"> / msapplication-TileColor — what the site itself declares as its colour;
 *   2. otherwise the most used non-neutral hex colour in its inline <style> blocks and style="" attributes.
 * Neutral colours (white, black, greys) are never a brand colour.
 */
export function extractBrandColor(html) {
  if (typeof html !== "string" || !html) return null;
  const source = html.slice(0, 400000);
  const metas = source.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metas) {
    if (!/name\s*=\s*["']?(theme-color|msapplication-TileColor)["'\s>]/i.test(tag)) continue;
    const content = tag.match(/content\s*=\s*["']?\s*(#[0-9a-f]{3,6})\b/i);
    const hex = normalizeHex(content?.[1]);
    if (hex && !isNeutral(hex)) return hex;
  }
  const styles = [
    ...(source.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []),
    ...(source.match(/style\s*=\s*"[^"]*"/gi) || []),
    ...(source.match(/style\s*=\s*'[^']*'/gi) || []),
  ].join("\n");
  const counts = new Map();
  for (const m of styles.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = normalizeHex(m[1]);
    if (!hex || isNeutral(hex)) continue;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  let best = null;
  for (const [hex, n] of counts) if (!best || n > best[1]) best = [hex, n];
  return best && best[1] >= 2 ? best[0] : null;
}

// ── The second colour (provider_sites.accent_color, 0205) ────────────────────────────────────────────────────────
// It colours the second tone of headlines and the soft cards (steps, rating). It is drawn as text on the page, so
// whatever the business picks is darkened toward PawPi brown until it reads (WCAG), never shown unreadable.

function mixHex(a, b, amount) {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const mix = (x, y) => Math.round(y + (x - y) * amount).toString(16).padStart(2, "0");
  return `#${mix(r1, r2)}${mix(g1, g2)}${mix(b1, b2)}`;
}

/** The colour, darkened toward brown just enough to reach `min` contrast on `bg` (4.5 = body text, 3 = large text). */
export function readableOn(hex, bg = CREAM, min = 4.5) {
  const colour = normalizeHex(hex);
  if (!colour) return null;
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mixHex(colour, BROWN, 1 - step * 0.05);
    if (contrastRatio(candidate, bg) >= min) return candidate;
  }
  return BROWN;
}

function toHsl(hex) {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${[f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Second colours that go with the main one, each already readable as text on the cream page: the complementary hue,
 * a neighbouring hue and a deep shade of the same hue. No model call: colour-wheel maths only.
 */
export function suggestSecond(hex) {
  const colour = normalizeHex(hex);
  if (!colour) return [];
  const [h, s] = toHsl(colour);
  const sat = Math.min(0.75, Math.max(0.35, s));
  const picks = [fromHsl((h + 180) % 360, sat, 0.36), fromHsl((h + 35) % 360, sat, 0.36), fromHsl(h, sat, 0.24)];
  return [...new Set(picks.map((p) => readableOn(p)))];
}
