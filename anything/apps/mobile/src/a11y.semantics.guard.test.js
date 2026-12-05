// Screen-reader semantics ratchet (night run R6-2, 2026-12). Round 3 gave every touchable a role; this guards the
// next layer, so new code cannot regress it:
//   1. every <TextInput> has an accessibilityLabel — a placeholder alone is not a name: VoiceOver stops reading
//      it once the field has text, and TalkBack reads it only as a hint (130 inputs were placeholder-only);
//   2. every <Switch> has an accessibilityLabel — otherwise it is announced as just "switch, off" (21 were bare);
//   3. any file that runs a looping / celebratory animation (Animated.loop, withRepeat, Confetti burst) reads the
//      OS Reduce Motion setting (useReducedMotion) so it can skip it.
// Exempt: elements with a {...spread} (the label may come from props) and the no-touch auth screens.
const fs = require("fs");
const path = require("path");
const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;

const SRC = path.join(__dirname);
const SKIP = new Set(["constants", "__create", "i18n", "node_modules"]);
const NO_TOUCH = /(^|\/)(utils\/auth|app\/auth)\/|welcome[^/]*\.jsx$|AuthWebView|useAuthModal|socialAuth/;

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) yield* files(path.join(dir, e.name));
    } else if (/\.(js|jsx)$/.test(e.name) && !/\.test\./.test(e.name)) yield path.join(dir, e.name);
  }
}

function unlabelled(tag) {
  const offenders = [];
  for (const f of files(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join("/");
    if (NO_TOUCH.test(rel)) continue;
    const code = fs.readFileSync(f, "utf8");
    if (!code.includes(`<${tag}`)) continue;
    let ast;
    try {
      ast = parser.parse(code, { sourceType: "module", plugins: ["jsx"] });
    } catch {
      continue;
    }
    traverse(ast, {
      JSXOpeningElement(p) {
        if (p.node.name.type !== "JSXIdentifier" || p.node.name.name !== tag) return;
        const attrs = p.node.attributes;
        if (attrs.some((a) => a.type === "JSXSpreadAttribute")) return;
        const named = attrs.some(
          (a) => a.type === "JSXAttribute" && (a.name.name === "accessibilityLabel" || a.name.name === "aria-label"),
        );
        if (!named) offenders.push(`${rel}:${p.node.loc.start.line}`);
      },
    });
  }
  return offenders;
}

test("every TextInput has an accessibilityLabel (a placeholder is not an accessible name)", () => {
  expect(unlabelled("TextInput")).toEqual([]);
});

test("every Switch has an accessibilityLabel", () => {
  expect(unlabelled("Switch")).toEqual([]);
});

test("looping / celebratory animations honour Reduce Motion", () => {
  const offenders = [];
  for (const f of files(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join("/");
    const code = fs.readFileSync(f, "utf8");
    const loops = /\bAnimated\.loop\(|\bwithRepeat\(/.test(code) || /Confetti\.jsx$/.test(rel);
    if (loops && !/useReducedMotion|isReduceMotionEnabled|ReduceMotion\./.test(code)) offenders.push(rel);
  }
  expect(offenders).toEqual([]);
});
