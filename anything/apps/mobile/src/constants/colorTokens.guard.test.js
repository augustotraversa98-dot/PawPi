// Ratchet from the 2026-10-17 consistency audit (V-05): a quoted hex that is byte-identical to an
// approved COLORS token must be written as the token, so the palette stays single-sourced.
// (Off-palette hexes are tracked separately in docs/qa/consistency-audit-2026-10-17.md and are not
// asserted here.)
import fs from "fs";
import path from "path";
import { COLORS } from "./colors";

const SRC = path.join(__dirname, "..");
const SKIP_DIRS = new Set(["constants", "__create", "i18n", "node_modules"]);
// Files that embed approved brand artwork VERBATIM (pawpi-brand-kit/logo/*.svg): their hexes are part of the drawing and
// must stay byte-identical to the kit (PawMark.brand.test.js), so they cannot be rewritten as tokens.
const SKIP_FILES = new Set([path.join("components", "ui", "PawMark.jsx")]);
const TOKENS = new Map(Object.entries(COLORS).map(([name, hex]) => [hex.toLowerCase(), name]));

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* files(path.join(dir, e.name));
    } else if (
      /\.(js|jsx)$/.test(e.name) &&
      !/\.test\./.test(e.name) &&
      !SKIP_FILES.has(path.relative(SRC, path.join(dir, e.name)))
    ) {
      yield path.join(dir, e.name);
    }
  }
}

test("no quoted hex literal duplicates a COLORS token", () => {
  const offenders = [];
  for (const f of files(SRC)) {
    const lines = fs.readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/["'](#[0-9A-Fa-f]{6})["']/g)) {
        const name = TOKENS.get(m[1].toLowerCase());
        if (name) offenders.push(`${path.relative(SRC, f)}:${i + 1} ${m[1]} -> COLORS.${name}`);
      }
    });
  }
  expect(offenders).toEqual([]);
});

// Brand kit §4 (night run, design lane 2026-12-10): the legacy "health palette" card #FFFBF7, sand #F5EDE4 and
// muted brown #8B7355 were near-copies of the kit tokens; muted brown was lighter than the kit's, so captions on
// Health read at about 4:1 on cream instead of the kit's 5:1. They now use COLORS everywhere and must not come back.
// Legacy peach #FFE5D9 followed on 2026-12-10 once Tats approved it (kit peach #FFD9B3).
const RETIRED = { "#fffbf7": "card", "#f5ede4": "sand", "#8b7355": "mutedBrown", "#ffe5d9": "peach" };

test("no retired health-palette hex comes back (use COLORS.card / sand / mutedBrown / peach)", () => {
  const offenders = [];
  for (const f of files(SRC)) {
    const lines = fs.readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/#[0-9A-Fa-f]{6}\b/g)) {
        const name = RETIRED[m[0].toLowerCase()];
        if (name) offenders.push(`${path.relative(SRC, f)}:${i + 1} ${m[0]} -> COLORS.${name}`);
      }
    });
  }
  for (const f of ["healthColors.js", "walkRoutineColors.js"]) {
    const src = fs.readFileSync(path.join(__dirname, f), "utf8");
    for (const hex of Object.keys(RETIRED)) if (src.toLowerCase().includes(hex)) offenders.push(`constants/${f} ${hex}`);
  }
  expect(offenders).toEqual([]);
});
