import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { FONT_PAIRS, FONT_PAIR_KEYS, DEFAULT_FONT_PAIR, fontFaces, fontPairLabel } from "./fonts.js";
import { readSitePatch } from "./patch.js";
import { renderSiteHtml } from "./render.js";
import { contrastRatio, readableOn, suggestSecond } from "./brand.js";

const PUBLIC = path.resolve(__dirname, "../../../public");
const MIGRATION = path.resolve(__dirname, "../../../../../../supabase/migrations/0205_site_look.sql");

describe("site font pairs", () => {
  it("serves every file from our own origin, and each file exists", () => {
    for (const key of FONT_PAIR_KEYS) {
      const f = fontFaces(key);
      for (const url of [...f.css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1])) {
        expect(url.startsWith("/fonts/")).toBe(true);
        expect(fs.existsSync(path.join(PUBLIC, url))).toBe(true);
      }
    }
  });

  it("matches the database check in 0205 exactly", () => {
    const sql = fs.readFileSync(MIGRATION, "utf8");
    const listed = [...sql.match(/font_pair = any \(array\[([\s\S]*?)\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...FONT_PAIR_KEYS].sort());
  });

  it("falls back to the default pair for unknown keys", () => {
    expect(fontFaces("nope").css).toBe(fontFaces(DEFAULT_FONT_PAIR).css);
    expect(fontPairLabel("clasica")).toBe("Yeseva One + Lato");
    expect(fontPairLabel("clinica")).toBe("Manrope");
    expect(Object.keys(FONT_PAIRS)).toContain(DEFAULT_FONT_PAIR);
  });

  it("validates font and second colour in a site PATCH", () => {
    expect(readSitePatch({ font_pair: "editorial" })).toEqual({ values: { font_pair: "editorial" } });
    expect(readSitePatch({ font_pair: "comic-sans" }).error).toBeTruthy();
    expect(readSitePatch({ accent_color: "#1E7E86" })).toEqual({ values: { accent_color: "#1e7e86" } });
    expect(readSitePatch({ accent_color: "x" }).error).toBeTruthy();
    expect(readSitePatch({ accent_color: null, font_pair: null })).toEqual({ values: { accent_color: null, font_pair: null } });
  });
});

describe("second colour", () => {
  it("suggests colours that read on the cream page", () => {
    for (const main of ["#ff6f61", "#0b2e59", "#ffe066", "#2e7d32"]) {
      const picks = suggestSecond(main);
      expect(picks.length).toBeGreaterThan(0);
      for (const hex of picks) expect(contrastRatio(hex, "#FFF7EF")).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(readableOn("#ffe066"), "#FFF7EF")).toBeGreaterThanOrEqual(4.5);
  });
});

const base = (site = {}, extra = {}) => ({
  provider: { id: 1, slug: "vet", name: "Vet", provider_type: "vet", avg_rating: null, review_count: 0 },
  site: { status: "live", theme: "calido", ...site },
  locations: [],
  services: [{ id: 1, name: "Consulta", price_cents: 100000, duration_min: 30 }],
  products: [],
  reviews: [],
  ...extra,
});

describe("site look in the page", () => {
  it("uses the chosen font pair and preloads its files", () => {
    const html = renderSiteHtml(base({ font_pair: "editorial" }), { url: "https://www.pawpi.info/sitio/vet" });
    expect(html).toContain("/fonts/sites/dm-serif-display-latin-400-normal.woff2");
    expect(html).toContain('rel="preload" href="/fonts/sites/dm-serif-display-latin-400-normal.woff2"');
    expect(html).not.toContain("yeseva-one");
  });

  it("draws headline accents in a readable version of the second colour", () => {
    const html = renderSiteHtml(base({ accent_color: "#ffe066" }), { url: "https://www.pawpi.info/sitio/vet" });
    expect(html).toContain(`h2 .a{color:${readableOn("#ffe066", "#FFF7EF", 3)}`);
  });

  it("shows the storefront photos as a gallery in every layout", () => {
    for (const theme of ["calido", "clinico", "jugueton"]) {
      const photos = ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg", "https://cdn.example.com/c.jpg"];
      const html = renderSiteHtml(base({ theme }, { photos }), { url: "https://www.pawpi.info/sitio/vet" });
      expect(html).toContain('class="gal g3"');
      for (const p of photos) expect(html).toContain(p);
    }
    expect(renderSiteHtml(base(), { url: "https://www.pawpi.info/sitio/vet" })).not.toContain('class="gal');
  });
});
