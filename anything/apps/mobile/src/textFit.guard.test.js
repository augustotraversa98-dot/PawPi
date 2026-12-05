// Ratchet from the round-5 text-fit sweep (R5-3): Spanish copy runs 20–40% longer than English and Android
// users run font scale 1.3–2.0. In React Native every child of a flexDirection:"row" container defaults to
// flexShrink: 0, so a <Text> measures against the FULL row width and pushes its sibling control (a Switch,
// a status pill, a chevron) off the right edge instead of wrapping. Rule: a <Text> that shares a row with
// one of those controls must be allowed to shrink — `flex: 1`, `flexShrink`, a width/maxWidth, or
// numberOfLines. Rows with flexWrap are exempt (they reflow), and styles that are not inline object
// literals (e.g. `styles.label`) can't be checked statically and are skipped.
const fs = require("fs");
const path = require("path");
const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;

const SRC = path.join(__dirname);
const SKIP = new Set(["constants", "__create", "i18n", "node_modules"]);
const CONTROL = /^(Switch|StatusPill|\w*Pill|\w*Badge|Chevron(Right|Down|Up))$/;

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) yield* files(path.join(dir, e.name));
    } else if (/\.jsx$/.test(e.name) && !/\.test\./.test(e.name)) yield path.join(dir, e.name);
  }
}

const nameOf = (el) => (el.openingElement.name.type === "JSXIdentifier" ? el.openingElement.name.name : null);
const attr = (el, n) => el.openingElement.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === n);

// Collect the object-literal properties of a style={...} value (object, or array of objects); null = unknown.
function styleKeys(el, code) {
  const a = attr(el, "style");
  if (!a) return { keys: new Set(), src: "", known: true };
  const expr = a.value?.expression;
  if (!expr) return { keys: new Set(), src: "", known: false };
  const src = code.slice(expr.start, expr.end);
  const keys = new Set();
  let known = true;
  const visit = (node) => {
    if (!node) return;
    if (node.type === "ObjectExpression") {
      for (const p of node.properties) {
        if (p.type === "ObjectProperty" && p.key) keys.add(p.key.name ?? p.key.value);
        else known = false; // spread
      }
    } else if (node.type === "ArrayExpression") node.elements.forEach(visit);
    else if (node.type === "ConditionalExpression") { visit(node.consequent); visit(node.alternate); }
    else if (node.type === "LogicalExpression") visit(node.right);
    else if (node.type === "MemberExpression" && /^TYPE$/.test(node.object.name)) { /* type scale only sets font */ }
    else known = false;
  };
  visit(expr);
  return { keys, src, known };
}

test("text beside a Switch / pill / chevron in a row can shrink instead of pushing the control off screen", () => {
  const offenders = [];
  for (const f of files(SRC)) {
    const code = fs.readFileSync(f, "utf8");
    if (!/flexDirection:\s*["']row/.test(code)) continue;
    let ast;
    try {
      ast = parser.parse(code, { sourceType: "module", plugins: ["jsx"] });
    } catch {
      continue;
    }
    traverse(ast, {
      JSXElement(p) {
        const row = styleKeys(p.node, code);
        if (!/flexDirection:\s*["']row/.test(row.src) || /flexWrap/.test(row.src)) return;
        const kids = p.node.children.filter((c) => c.type === "JSXElement");
        if (!kids.some((k) => CONTROL.test(nameOf(k) || ""))) return;
        for (const k of kids) {
          if (nameOf(k) !== "Text") continue;
          if (attr(k, "numberOfLines")) continue;
          // Literal text ("Rx") has a known, short width; only translated/user content can grow.
          if (!k.children.some((c) => c.type === "JSXExpressionContainer" && c.expression.type !== "JSXEmptyExpression")) continue;
          const s = styleKeys(k, code);
          if (!s.known) continue;
          if (["flex", "flexShrink", "width", "maxWidth"].some((key) => s.keys.has(key))) continue;
          offenders.push(`${path.relative(SRC, f)}:${k.loc.start.line}`);
        }
      },
    });
  }
  expect(offenders).toEqual([]);
});
