// A screen size read once at module load (`const { width } = Dimensions.get("window")` at the top of a file) goes
// stale: on Android it can be read before the window has its final size, and it never follows rotation, split
// screen or a foldable. That shrank the moment photo to ~72% of the screen on Android (2026-12-04). Components read
// the live size with useWindowDimensions() instead.
import fs from "fs";
import path from "path";

const SRC = path.join(__dirname, "..");
const SKIP_DIRS = new Set(["node_modules"]);

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* files(path.join(dir, e.name));
    } else if (/\.(js|jsx|ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) {
      yield path.join(dir, e.name);
    }
  }
}

test("no file reads the window size once at module load", () => {
  const offenders = [];
  for (const f of files(SRC)) {
    fs.readFileSync(f, "utf8")
      .split("\n")
      .forEach((line, i) => {
        // Unindented = module scope.
        if (/^(export\s+)?(const|let|var)\s.*Dimensions\.get\(/.test(line)) {
          offenders.push(`${path.relative(SRC, f)}:${i + 1}`);
        }
      });
  }
  expect(offenders).toEqual([]);
});
