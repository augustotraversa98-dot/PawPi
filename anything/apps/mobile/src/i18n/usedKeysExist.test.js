// Every translation key the code asks for must exist in BOTH locale files. A typo or a forgotten key renders
// as the raw key ("health.vetRecord.titel") or falls back to English on a Spanish screen — parity tests can't
// see it because the key is missing from both files. This scans src/ for literal t("a.b") calls and, for
// template keys like t(`discover.cap.${c}`), checks that the fixed prefix is a group in both files.
const fs = require("fs");
const path = require("path");

const en = require("./locales/en.json");
const es = require("./locales/es.json");

const SRC = path.join(__dirname, "..");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && e.name !== "__tests__") walk(p, out);
    } else if (/\.(jsx?|tsx?)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

const lookup = (catalog, key) => key.split(".").reduce((node, part) => (node == null ? node : node[part]), catalog);

// A key resolves when it is a string, a plural family (key_one / key_other), or a group used with returnObjects.
function resolves(catalog, key) {
  if (lookup(catalog, key) != null) return true;
  return lookup(catalog, `${key}_one`) != null || lookup(catalog, `${key}_other`) != null;
}

const isGroup = (catalog, prefix) => {
  const node = lookup(catalog, prefix);
  return node != null && typeof node === "object";
};

const LITERAL = /(?<![\w.])(?:t|i18n\.t|i18next\.t)\(\s*["'`]([A-Za-z][\w-]*(?:\.[\w-]+)+)["'`]/g;
// t(`a.b.${x}`) / t(`a.b.${x}.title`): the part before the first ${ must end in "." to be a group prefix.
const TEMPLATE = /(?<![\w.])(?:t|i18n\.t|i18next\.t)\(\s*`([A-Za-z][\w.-]*\.)\$\{/g;

// src/i18n itself only mentions keys in comments and helpers.
const files = walk(SRC).filter((f) => !f.startsWith(path.join(SRC, "i18n") + path.sep));

describe("translation keys used in code", () => {
  test("every literal t('a.b') key exists in en.json and es.json", () => {
    const missing = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      for (const m of source.matchAll(LITERAL)) {
        const key = m[1];
        const where = path.relative(SRC, file);
        if (!resolves(en, key)) missing.push(`${where}: ${key} (en)`);
        if (!resolves(es, key)) missing.push(`${where}: ${key} (es)`);
      }
    }
    expect(missing).toEqual([]);
  });

  test("every t(`a.b.${x}`) prefix is a group in en.json and es.json", () => {
    const missing = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      for (const m of source.matchAll(TEMPLATE)) {
        const prefix = m[1].slice(0, -1);
        const where = path.relative(SRC, file);
        if (!isGroup(en, prefix)) missing.push(`${where}: ${prefix}.* (en)`);
        if (!isGroup(es, prefix)) missing.push(`${where}: ${prefix}.* (es)`);
      }
    }
    expect(missing).toEqual([]);
  });

  test("the scan finds keys (guards against a broken pattern)", () => {
    const count = files.reduce((n, f) => n + [...fs.readFileSync(f, "utf8").matchAll(LITERAL)].length, 0);
    expect(count).toBeGreaterThan(1000);
  });
});
