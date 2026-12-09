// Every icon-only button needs a spoken name (night run 2026-12-02). A <TouchableOpacity>, <Pressable>
// or <PressableScale> whose only child is an icon (`<Icon size=… />`) and that has no
// accessibilityLabel is announced as just "button" by VoiceOver / TalkBack. This scan fails on any new
// one and names the file and line. Labels come from the EN + ES catalogs (common.* keys).
import fs from "fs";
import path from "path";

const SRC = path.join(__dirname, "..");
const ICON_ONLY = /<(TouchableOpacity|Pressable|PressableScale)\b((?:[^<>]|=>|\{[^{}]*\})*?)>\s*<([A-Z][A-Za-z0-9]*)\s+size=\{?[^/]*?\/>\s*<\/\1>/gs;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "testing") walk(full, out);
    } else if (entry.name.endsWith(".jsx") && !entry.name.includes(".test.")) out.push(full);
  }
  return out;
}

it("no icon-only button without an accessibilityLabel", () => {
  const offenders = [];
  for (const file of walk(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    for (const m of text.matchAll(ICON_ONLY)) {
      if (/accessibilityLabel|accessible=\{false\}/.test(m[2])) continue;
      offenders.push(`${path.relative(SRC, file)}:${text.slice(0, m.index).split("\n").length} (${m[3]})`);
    }
  }
  expect(offenders).toEqual([]);
});
