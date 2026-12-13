// PawPi Sites: the type pairs a business can pick for its site (provider_sites.font_pair). Leaf module: no imports.
//
// A curated list, not the whole Google Fonts catalogue: every pair here reads well in Spanish at small sizes, and the
// files are self-hosted under public/fonts (OFL licences alongside), so a public site never calls Google. Each pair is
// a title face (one file, used for every heading weight) and a body face (regular, bold, heavy).
// The keys are stored in the database (0205 check constraint): never rename one, only add.

const F = (file) => `/fonts/${file}`;
const S = (file) => `/fonts/sites/${file}`;

export const DEFAULT_FONT_PAIR = "clasica";

export const FONT_PAIRS = {
  clasica: {
    title: { name: "Yeseva One", file: F("yeseva-one-latin-400-normal.woff2"), fallback: "serif" },
    body: { name: "Lato", files: [F("lato-latin-400-normal.woff2"), F("lato-latin-700-normal.woff2"), F("lato-latin-900-normal.woff2")] },
  },
  editorial: {
    title: { name: "DM Serif Display", file: S("dm-serif-display-latin-400-normal.woff2"), fallback: "serif" },
    body: { name: "DM Sans", files: [S("dm-sans-latin-400-normal.woff2"), S("dm-sans-latin-700-normal.woff2"), S("dm-sans-latin-800-normal.woff2")] },
  },
  elegante: {
    title: { name: "Playfair Display", file: S("playfair-display-latin-800-normal.woff2"), fallback: "serif" },
    body: {
      name: "Source Sans 3",
      files: [S("source-sans-3-latin-400-normal.woff2"), S("source-sans-3-latin-700-normal.woff2"), S("source-sans-3-latin-900-normal.woff2")],
    },
  },
  calida: {
    title: { name: "Young Serif", file: S("young-serif-latin-400-normal.woff2"), fallback: "serif" },
    body: { name: "Work Sans", files: [S("work-sans-latin-400-normal.woff2"), S("work-sans-latin-700-normal.woff2"), S("work-sans-latin-800-normal.woff2")] },
  },
  moderna: {
    title: { name: "Bricolage Grotesque", file: S("bricolage-grotesque-latin-800-normal.woff2"), fallback: "sans-serif" },
    body: { name: "Karla", files: [S("karla-latin-400-normal.woff2"), S("karla-latin-700-normal.woff2"), S("karla-latin-800-normal.woff2")] },
  },
  fresca: {
    title: { name: "Poppins", file: S("poppins-latin-700-normal.woff2"), fallback: "sans-serif" },
    body: { name: "Inter", files: [S("inter-latin-400-normal.woff2"), S("inter-latin-700-normal.woff2"), S("inter-latin-800-normal.woff2")] },
  },
  urbana: {
    title: { name: "Montserrat", file: S("montserrat-latin-800-normal.woff2"), fallback: "sans-serif" },
    body: { name: "Open Sans", files: [S("open-sans-latin-400-normal.woff2"), S("open-sans-latin-700-normal.woff2"), S("open-sans-latin-800-normal.woff2")] },
  },
  clinica: {
    title: { name: "Manrope", file: S("manrope-latin-800-normal.woff2"), fallback: "sans-serif" },
    body: { name: "Manrope", files: [S("manrope-latin-400-normal.woff2"), S("manrope-latin-700-normal.woff2"), S("manrope-latin-800-normal.woff2")] },
  },
  divertida: {
    title: { name: "Fredoka", file: S("fredoka-latin-600-normal.woff2"), fallback: "sans-serif" },
    body: { name: "Nunito", variable: F("nunito-latin-wght-normal.woff2") },
  },
  amigable: {
    title: { name: "Nunito", file: F("nunito-latin-wght-normal.woff2"), weight: 800, fallback: "sans-serif" },
    body: { name: "Nunito", variable: F("nunito-latin-wght-normal.woff2") },
  },
};

export const FONT_PAIR_KEYS = Object.keys(FONT_PAIRS);

export function fontPairOf(key) {
  return FONT_PAIRS[key] ?? FONT_PAIRS[DEFAULT_FONT_PAIR];
}

/** "Yeseva One + Lato" — the label the picker shows (font names are not translated). */
export function fontPairLabel(key) {
  const p = fontPairOf(key);
  return p.title.name === p.body.name ? p.title.name : `${p.title.name} + ${p.body.name}`;
}

const SANS = `system-ui,-apple-system,"Segoe UI",sans-serif`;
const SERIF = `Georgia,"Times New Roman",serif`;

/**
 * The @font-face rules and font stacks for a pair. The faces are registered under neutral names ("Site Title",
 * "Site Body") so the stylesheet never names a font: the title file answers every heading weight, the body files
 * answer 400 / 700 / 800-900.
 */
export function fontFaces(key) {
  const p = fontPairOf(key);
  const face = (family, src, weight) =>
    `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(${src}) format("woff2")}`;
  const rules = [face("Site Title", p.title.file, "1 1000")];
  if (p.body.variable) rules.push(face("Site Body", p.body.variable, "200 1000"));
  else {
    const [regular, bold, heavy] = p.body.files;
    rules.push(face("Site Body", regular, 400), face("Site Body", bold, 700), face("Site Body", heavy, "800 900"));
  }
  return {
    css: rules.join("\n"),
    title: `"Site Title",${p.title.fallback === "serif" ? SERIF : SANS}`,
    body: `"Site Body",${SANS}`,
    // The title face's own weight: a variable file (Nunito) needs it asked for; a single-weight file ignores it.
    titleWeight: p.title.weight ?? 400,
    preload: [p.title.file, p.body.variable ?? p.body.files[0]],
  };
}
