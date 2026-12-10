// Every in-app link must open a screen that exists.
//
// Why: when the tabs were reordered before, some links kept pointing at the old places and broke silently (a push to a
// route that does not exist shows "Not found"). On 2026-12-10 the centre tab became Voice and Care (route `training`)
// moved from app/(tabs)/ to the root stack. This guard reads every route literal the app navigates to — router.push /
// replace / navigate, <Redirect href>, `pathname:`, goBackOr / goMenu fallbacks, the notification routes (`*_ROUTE`
// constants and the type → route maps) — and checks each one against the files in src/app. A literal that points at a
// screen that is not there fails here, naming the file and line.

import fs from "fs";
import path from "path";

const SRC = path.join(__dirname, "..");
const APP = __dirname;

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && e.name !== "__create") yield* files(path.join(dir, e.name));
    } else if (/\.(js|jsx|ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) {
      yield path.join(dir, e.name);
    }
  }
}

// URL paths of the app's screens: groups like (tabs) are not part of the URL, index is the folder itself.
function screenPatterns() {
  const out = [];
  for (const file of files(APP)) {
    const rel = path.relative(APP, file).replace(/\\/g, "/").replace(/\.(jsx|tsx|js|ts)$/, "");
    const parts = rel.split("/");
    const last = parts[parts.length - 1];
    if (last.startsWith("_") || last.startsWith("+")) continue;
    const segs = parts.filter((p) => !/^\(.*\)$/.test(p));
    if (segs[segs.length - 1] === "index") segs.pop();
    const source = "^/" + segs.map((s) => (/^\[.*\]$/.test(s) ? "[^/]+" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/") + "$";
    out.push(new RegExp(source.replace("^/$", "^/$")));
  }
  return out;
}

const ROUTE = String.raw`["'\`](\/(?!api\/)[A-Za-z0-9_\-()/\[\]]*)(?:\?[^"'\`]*)?["'\`]`;
const CONTEXTS = [
  new RegExp(String.raw`\b(?:push|replace|navigate|dismissTo)\(\s*` + ROUTE, "g"),
  new RegExp(String.raw`\bpathname:\s*` + ROUTE, "g"),
  new RegExp(String.raw`\bhref[=:]\s*\{?\s*` + ROUTE, "g"),
  new RegExp(String.raw`\bgoBackOr\(\s*\w+,\s*` + ROUTE, "g"),
  new RegExp(String.raw`\bgoMenu\(\s*` + ROUTE, "g"),
  new RegExp(String.raw`\b[A-Z_]*ROUTE[A-Z_]*\s*=\s*` + ROUTE, "g"),
  // type → route maps, e.g. notificationGenerator's `feeding: "/(tabs)/health"`
  new RegExp(String.raw`^\s*[a-z_]+:\s*` + ROUTE + String.raw`,?\s*$`, "gm"),
];

function routeLiterals() {
  const found = [];
  for (const file of files(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    for (const re of CONTEXTS) {
      for (const m of text.matchAll(re)) {
        const line = text.slice(0, m.index).split("\n").length;
        found.push({ route: m[1], where: `${path.relative(SRC, file)}:${line}` });
      }
    }
  }
  return found;
}

const toUrl = (route) => {
  const url = "/" + route.split("/").filter((p) => p && !/^\(.*\)$/.test(p)).join("/");
  return url;
};

test("every route the app links to is a screen that exists", () => {
  const screens = screenPatterns();
  const literals = routeLiterals();
  // The scan must actually see the app's links (a regex typo would otherwise pass everything).
  expect(literals.length).toBeGreaterThan(150);
  const dead = literals.filter(({ route }) => !screens.some((re) => re.test(toUrl(route))));
  expect(dead.map((d) => `${d.where} ${d.route}`)).toEqual([]);
});

test("the tab moves of 2026-12-10 resolve: Voice is a tab, Care is the root /training screen", () => {
  const screens = screenPatterns();
  const exists = (r) => screens.some((re) => re.test(toUrl(r)));
  expect(fs.existsSync(path.join(APP, "(tabs)", "voice.jsx"))).toBe(true);
  expect(fs.existsSync(path.join(APP, "(tabs)", "training.jsx"))).toBe(false);
  expect(fs.existsSync(path.join(APP, "training.jsx"))).toBe(true);
  // An old pawpi://training link keeps opening Care: the URL did not change.
  expect(exists("/training")).toBe(true);
  expect(exists("/(tabs)/voice")).toBe(true);
  // Nothing links to Care as a tab any more.
  const stale = routeLiterals().filter(({ route }) => route.startsWith("/(tabs)/training"));
  expect(stale).toEqual([]);
});
