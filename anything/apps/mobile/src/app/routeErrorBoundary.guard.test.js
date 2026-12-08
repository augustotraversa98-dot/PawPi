// Guard: every pushed screen outside the tab shell (and every group layout) exports a route-level
// ErrorBoundary, so a render crash shows a recoverable "Try again / Go home" for that screen.
// Without it the crash reaches the root boundary, which replaces the WHOLE app and whose
// "Try again" re-mounts the same navigation state — the same screen crashes again.
const fs = require("fs");
const path = require("path");

const APP = path.join(__dirname);
// The launch gate itself ("/"): its fallback's "Go home" would replace it with itself.
const EXEMPT = new Set(["index.jsx", "_layout.jsx"]);

function routeFiles() {
  const top = fs
    .readdirSync(APP)
    .filter((f) => f.endsWith(".jsx") && !f.includes(".test.") && !EXEMPT.has(f))
    .map((f) => path.join(APP, f));
  const layouts = ["business", "service", "auth", "(tabs)", path.join("(tabs)", "more")].map((d) =>
    path.join(APP, d, "_layout.jsx"),
  );
  return [...top, ...layouts];
}

test("every stack screen and group layout exports a route ErrorBoundary", () => {
  const missing = routeFiles().filter(
    (f) => !/export\s*\{\s*RouteErrorBoundary as ErrorBoundary\s*\}/.test(fs.readFileSync(f, "utf8")),
  );
  expect(missing.map((f) => path.relative(APP, f))).toEqual([]);
});
