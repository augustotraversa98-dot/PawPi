// EDGE-TO-EDGE MODAL GUARD — fails the build when a new <Modal> ignores the system bars on Android.
//
// Why: Expo SDK 54 turns Android edge-to-edge on, and RN 0.81's ReactModalHostView then draws EVERY
// <Modal> under the status bar and the navigation bar (statusBarTranslucent / navigationBarTranslucent
// are forced on). So, on Android:
//   - a `presentationStyle="pageSheet"` modal is a FULL-SCREEN window: its header needs the status-bar
//     inset and its last button / scroll end needs the nav-bar inset;
//   - a transparent bottom sheet needs the nav-bar inset under its last button (3-button nav is 48dp);
//   - a plain full-screen modal needs both.
// Shared helpers: hooks/useSheetInsets (useSafeInsetsOrZero, usePageSheetTopInset — the top inset is
// Android-only because an iOS pageSheet already starts below the status bar), KeyboardSafeSheet.
//
// Source-level like keyboardSafety.guard.test.js: jest cannot lay anything out, so this pins the RULE
// by scanning every <Modal> under src/ and checking its JSX subtree mentions an inset.
//
// Rules
//  1. pageSheet modal: subtree uses a top inset AND a bottom inset (or is listed with a reason).
//  2. transparent modal: a centred dialog (justifyContent "center", no "flex-end") is exempt; any other
//     transparent modal (bottom sheet / full-window overlay) uses a bottom inset (or is listed).
//  3. full-screen modal (neither): uses a top inset AND a bottom inset (or is listed).
//  4. Allowlist is honest: every entry exists and still trips the rule it excuses.
//  5. A pageSheet never pads by a bare `insets.top`: on iOS the sheet already starts below the status
//     bar and the root SafeAreaProvider's top inset (~59pt) would open a blank band above the header.
//     Use usePageSheetTopInset() (Android only), or gate it on Platform.OS === "android".

const fs = require("fs");
const path = require("path");
const { parse } = require("@babel/parser");
const traverse = require("@babel/traverse").default;

const SRC = path.resolve(__dirname, "..");

const TOP = /\b(sheetTop|insets\??\.top|topInset|SafeAreaView)\b/;
const BOTTOM = /\b(insets\??\.bottom|bottomInset|androidBottom|SafeAreaView)\b/;

// Key: "<file>#<n>" = the n-th <Modal> in the file (0-based, source order). Each needs a reason.
const ALLOWED = {
  // pageSheets whose inset lives in a child component / fixed padding that clears the bars.
  "components/SmartEntry/VoiceControls.jsx#0":
    "the only child is VoiceConsentScreen, which pads itself by insets.top / insets.bottom (R2-J-08)",
  "components/onboarding/VoiceSetupBar.jsx#0":
    "the onboarding-by-voice consent: the only child is VoiceConsentScreen, which pads itself by insets.top / insets.bottom",
  "components/Services/SearchVoiceButton.jsx#0":
    "the talk-to-search consent: the only child is VoiceConsentScreen, which pads itself by insets.top / insets.bottom",
  "app/(tabs)/voice.jsx#0":
    "the Voice tab's consent: the only child is VoiceConsentScreen, which pads itself by insets.top / insets.bottom",
  "app/service/provider.jsx#0":
    "product-detail pageSheet: the body is ProductDetail, which pads its scroll end and Add-to-cart bar by the bottom inset (R2-H-15)",
  "components/Providers/StorefrontCatalog.jsx#0":
    "scroll end has a fixed 140pt padding; the pinned StorefrontCartBar / StorefrontCheckoutSheet apply the bottom inset themselves (R2-H-15)",
  "components/Health/Pee/PeeTrackerModal.jsx#0":
    "scroll end has a fixed 120pt padding (> 48dp 3-button nav bar); no pinned footer",
  "components/Health/Poo/PooTrackerModal.jsx#0":
    "scroll end has a fixed 120pt padding (> 48dp 3-button nav bar); no pinned footer",
  "components/Health/Weight/WeightModal.jsx#0":
    "scroll end has a fixed 120pt padding (> 48dp 3-button nav bar); no pinned footer",
  "components/Health/WellnessCheck/WellnessLogModal.jsx#0":
    "scroll end has a fixed 120pt padding (> 48dp 3-button nav bar); no pinned footer",
  "components/Health/HealthInsights.jsx#0":
    "HealthInsights is hidden (constants/healthSections.js, AUDIT A-13: sample data); fix when the section returns",
  "components/Health/VetRecord/AddDocumentModal.jsx#0":
    "the body comes from renderBody() outside the <Modal> JSX; renderForm pads its scroll end by 60 + insets.bottom",
  "utils/auth/useAuthModal.jsx#0":
    "auth is no-touch for agents; the sign-in WebView fills the window. Owner to review",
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

const attrText = (src, el, name) => {
  const a = el.openingElement.attributes.find((x) => x.type === "JSXAttribute" && x.name?.name === name);
  if (!a) return null;
  return a.value ? src.slice(a.value.start, a.value.end) : "true";
};

/** Every <Modal> in `src`: { index, line, kind, top, bottom, dialog }. */
function modalsIn(src) {
  const ast = parse(src, { sourceType: "module", plugins: ["jsx", "typescript"] });
  const found = [];
  traverse(ast, {
    JSXElement(p) {
      if (!["Modal", "SheetModal"].includes(p.node.openingElement.name.name)) return;
      const body = src.slice(p.node.start, p.node.end);
      // The backdrop = the Modal's first element child; a centred dialog centres it.
      const backdrop = p.node.children.find((c) => c.type === "JSXElement");
      const backdropOpen = backdrop ? src.slice(backdrop.openingElement.start, backdrop.openingElement.end) : "";
      const presentation = attrText(src, p.node, "presentationStyle") || "";
      const transparent = attrText(src, p.node, "transparent");
      const kind = presentation.includes("pageSheet")
        ? "pageSheet"
        : transparent && transparent !== "{false}"
          ? "transparent"
          : "fullscreen";
      found.push({
        index: found.length,
        line: p.node.loc.start.line,
        kind,
        top: TOP.test(body),
        bottom: BOTTOM.test(body),
        dialog: /justifyContent: "center"/.test(backdropOpen),
        bareTop:
          kind === "pageSheet" &&
          /\binsets\??\.top\b/.test(body.replace(/Platform\.OS === "android" \? insets\??\.top/g, "")),
      });
    },
  });
  return found;
}

/** The rule a modal breaks, or null. */
function violation(m) {
  if (m.kind === "pageSheet" && !(m.top && m.bottom)) {
    return `pageSheet without ${m.top ? "" : "top "}${m.bottom ? "" : "bottom "}inset`.replace("  ", " ");
  }
  if (m.kind === "transparent" && !m.dialog && !m.bottom) return "bottom sheet without bottom inset";
  if (m.kind === "fullscreen" && !(m.top && m.bottom)) return "full-screen modal without top+bottom insets";
  return null;
}

const rel = (file) => path.relative(SRC, file).split(path.sep).join("/");
const MODALS = sourceFiles(SRC)
  .map((file) => ({ rel: rel(file), src: fs.readFileSync(file, "utf8") }))
  .filter((f) => /<(Sheet)?Modal\b/.test(f.src))
  // The shared sheet shell is the implementation (footer padding computed from insets.bottom).
  .filter((f) => f.rel !== "components/KeyboardSafeSheet.jsx")
  // SheetModal (components/SheetModal.jsx) is a drop-in <Modal> for slide-up sheets (fading dim): audited like a <Modal>.
  // Its own inner <Modal> only wraps the caller's children, which are audited where they are written.
  .filter((f) => f.rel !== "components/SheetModal.jsx")
  .flatMap((f) => modalsIn(f.src).map((m) => ({ ...m, key: `${f.rel}#${m.index}`, at: `${f.rel}:${m.line}` })));

describe("edge-to-edge modal inset guard", () => {
  it("scans a plausible number of modals (guards against a broken scanner)", () => {
    expect(MODALS.length).toBeGreaterThan(40);
    expect(MODALS.filter((m) => m.kind === "pageSheet").length).toBeGreaterThan(20);
  });

  it("every pageSheet / bottom sheet / full-screen modal applies the system-bar insets (or is listed)", () => {
    const offenders = MODALS.filter((m) => violation(m) && !(m.key in ALLOWED)).map(
      (m) => `${m.at} (${m.key}): ${violation(m)}`,
    );
    // A failure means a NEW modal draws under the Android status / navigation bar. Fix it with
    // hooks/useSheetInsets: header paddingTop + usePageSheetTopInset() (pageSheet) and the last
    // button / scroll end paddingBottom + useSafeInsetsOrZero().bottom. Or build it on KeyboardSafeSheet.
    expect(offenders).toEqual([]);
  });

  it("allowlist is honest: every entry exists and still needs its exception", () => {
    const byKey = Object.fromEntries(MODALS.map((m) => [m.key, m]));
    const stale = Object.keys(ALLOWED).filter((key) => !byKey[key] || !violation(byKey[key]));
    expect(stale).toEqual([]);
  });

  it("rule 5: no pageSheet pads by a bare insets.top (iOS double inset)", () => {
    const offenders = MODALS.filter((m) => m.bareTop).map((m) => m.at);
    expect(offenders).toEqual([]);
  });

  describe("analyzer sanity", () => {
    it("rule 5 flags a bare insets.top in a pageSheet only", () => {
      expect(modalsIn(`<Modal presentationStyle="pageSheet"><View style={{ paddingTop: insets.top }} /></Modal>`)[0].bareTop).toBe(true);
      expect(modalsIn(`<Modal presentationStyle="pageSheet"><View style={{ paddingTop: sheetTop }} /></Modal>`)[0].bareTop).toBe(false);
      expect(
        modalsIn(`<Modal presentationStyle="pageSheet"><View style={{ paddingTop: (Platform.OS === "android" ? insets.top : 0) }} /></Modal>`)[0].bareTop,
      ).toBe(false);
      expect(modalsIn(`<Modal><View style={{ paddingTop: insets.top }} /></Modal>`)[0].bareTop).toBe(false);
    });
    const one = (code) => modalsIn(code)[0];
    it("flags a pageSheet with no insets and clears one with both", () => {
      expect(violation(one(`<Modal presentationStyle="pageSheet"><View /></Modal>`))).toMatch(/top bottom/);
      expect(
        violation(one(`<Modal presentationStyle="pageSheet"><View style={{ paddingTop: sheetTop, paddingBottom: 8 + bottomInset }} /></Modal>`)),
      ).toBeNull();
    });
    it("flags a transparent bottom sheet without a bottom inset; exempts a centred dialog", () => {
      expect(violation(one(`<Modal transparent><View style={{ justifyContent: "flex-end" }} /></Modal>`))).toMatch(/bottom/);
      expect(violation(one(`<Modal transparent><View style={{ justifyContent: "center" }} /></Modal>`))).toBeNull();
      expect(violation(one(`<Modal transparent={true}><View style={{ paddingBottom: insets.bottom }} /></Modal>`))).toBeNull();
    });
    it("treats transparent={false} as full-screen", () => {
      expect(one(`<Modal transparent={false}><View /></Modal>`).kind).toBe("fullscreen");
    });
  });
});
