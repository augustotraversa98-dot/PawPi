// ANDROID BACK GUARD — fails the build when a new overlay ignores the hardware / gesture Back.
//
// Android Back on an RN <Modal> calls `onRequestClose`. Without it Back does nothing at all (the user
// is stuck behind the sheet; older RN versions also warned/crashed), and a no-op `() => {}` is the
// same trap. The shared shells take the same handler under their own name:
//   <Modal onRequestClose>, <KeyboardSafeSheet onRequestClose>, <KeyboardSafeFormModal onClose>.
// BackHandler listeners must be removed (`.remove()` on the subscription in the effect cleanup), or a
// screen that is gone keeps eating Back presses.
//
// Source-level (like modalInsets.guard.test.js): scans every non-test .js/.jsx under src/.
//
// Rules
//  1. every <Modal> / <KeyboardSafeSheet> has onRequestClose, and <KeyboardSafeFormModal> has onClose;
//  2. that handler is not an empty function (`() => {}`, `() => null`, `() => undefined`);
//  3. every BackHandler.addEventListener result is kept and `.remove()`d in the same file;
//  4. the deprecated BackHandler.removeEventListener (gone in RN 0.77+) is never used.
// Night run 7 (R7-2), Android Back audit.

const fs = require("fs");
const path = require("path");
const { parse } = require("@babel/parser");
const traverse = require("@babel/traverse").default;

const SRC = path.resolve(__dirname, "..");

// Element name -> the prop Android Back is wired to.
const BACK_PROP = {
  Modal: "onRequestClose",
  // The fading slide-up sheet (components/SheetModal.jsx), a drop-in <Modal>.
  SheetModal: "onRequestClose",
  KeyboardSafeSheet: "onRequestClose",
  KeyboardSafeFormModal: "onClose",
};

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__create") continue;
      sourceFiles(full, out);
    } else if (/\.jsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const isNoop = (expr) =>
  (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression") &&
  ((expr.body.type === "BlockStatement" && expr.body.body.length === 0) ||
    expr.body.type === "NullLiteral" ||
    (expr.body.type === "Identifier" && expr.body.name === "undefined"));

const FILES = sourceFiles(SRC).map((file) => {
  const src = fs.readFileSync(file, "utf8");
  return { rel: path.relative(SRC, file).split(path.sep).join("/"), src };
});

const overlays = [];
const backHandlers = [];
for (const { rel, src } of FILES) {
  if (!/<(Modal|SheetModal|KeyboardSafeSheet|KeyboardSafeFormModal)\b|BackHandler/.test(src)) continue;
  const ast = parse(src, { sourceType: "module", plugins: ["jsx", "typescript"] });
  traverse(ast, {
    JSXOpeningElement(p) {
      const name = p.node.name.type === "JSXIdentifier" ? p.node.name.name : null;
      const prop = name && BACK_PROP[name];
      if (!prop) return;
      const spread = p.node.attributes.some((a) => a.type === "JSXSpreadAttribute");
      const attr = p.node.attributes.find((a) => a.type === "JSXAttribute" && a.name?.name === prop);
      const expr = attr?.value?.type === "JSXExpressionContainer" ? attr.value.expression : null;
      overlays.push({
        where: `${rel}:${p.node.loc.start.line} <${name}>`,
        prop,
        missing: !attr && !spread,
        noop: !!expr && isNoop(expr),
      });
    },
    MemberExpression(p) {
      const { object, property } = p.node;
      if (object.type !== "Identifier" || object.name !== "BackHandler") return;
      const call = p.parentPath.isCallExpression() ? p.parentPath : null;
      if (property.name === "removeEventListener") {
        backHandlers.push({ where: `${rel}:${p.node.loc.start.line}`, problem: "uses removed BackHandler.removeEventListener" });
      }
      if (property.name !== "addEventListener" || !call) return;
      const decl = call.parentPath.isVariableDeclarator() ? call.parentPath.node.id : null;
      const kept = decl?.type === "Identifier" ? decl.name : null;
      const removed = kept && new RegExp(`\\b${kept}\\??\\.remove\\(\\)`).test(src);
      if (!removed) {
        backHandlers.push({
          where: `${rel}:${p.node.loc.start.line}`,
          problem: "addEventListener subscription is not kept in a const and .remove()d",
        });
      }
    },
  });
}

test("the scan finds the app's overlays (sanity)", () => {
  expect(overlays.length).toBeGreaterThan(60);
  expect(overlays.some((o) => o.where.startsWith("components/KeyboardSafeSheet.jsx"))).toBe(true);
});

test("every Modal / sheet wires Android Back (onRequestClose, or onClose on KeyboardSafeFormModal)", () => {
  const offenders = overlays.filter((o) => o.missing).map((o) => `${o.where} has no ${o.prop}`);
  expect(offenders).toEqual([]);
});

test("no Modal / sheet wires Android Back to an empty function", () => {
  const offenders = overlays.filter((o) => o.noop).map((o) => `${o.where}: ${o.prop} is a no-op`);
  expect(offenders).toEqual([]);
});

test("every BackHandler listener is removed with subscription.remove()", () => {
  expect(backHandlers).toEqual([]);
});
