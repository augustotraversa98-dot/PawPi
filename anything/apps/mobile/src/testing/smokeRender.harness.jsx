// Shared harness for smokeRender.shard*.test.jsx (night run 2026-12-02, bug hunt step 1). Not a test itself.
// Smoke render of EVERY route screen. Permanent guard.
//
// Each screen under src/app/** (layouts and config files excluded) is rendered on iOS and Android
// against a fake API in five states:
//   loading    — every request hangs;
//   empty      — every request answers 200 with no data;
//   error      — every request answers 500;
//   pet        — signed in with one dog (/api/pets, /api/user-profile answer), everything else empty;
//   signedOut  — every request answers 401.
// Route params are always EMPTY (the worst case of a bad deep link). Native modules come from the
// jest-expo preset plus the stubs below. Any render error, including one thrown from an effect and
// caught by React, fails the test and names the screen + state. Network-shaped crashes need
// endpoint-specific fixtures and are covered by each screen's own suite.

import fs from "fs";
import path from "path";
import React from "react";
import { Platform } from "react-native";
import { render, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("react-i18next", () => ({
  ...require("@/i18n/testMock").makeReactI18nextMock(),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
jest.mock("expo/fetch", () => ({ fetch: (...args) => global.fetch(...args) }));
jest.mock("react-native-webview", () => {
  const React = require("react");
  const WebView = React.forwardRef((props, ref) => React.createElement("WebView", props));
  return { __esModule: true, default: WebView, WebView };
});
jest.mock("expo-av", () => {
  const React = require("react");
  const sound = { playAsync: jest.fn(), pauseAsync: jest.fn(), stopAsync: jest.fn(), unloadAsync: jest.fn(), setOnPlaybackStatusUpdate: jest.fn() };
  return {
    __esModule: true,
    Audio: { Sound: { createAsync: jest.fn(async () => ({ sound })) }, setAudioModeAsync: jest.fn(), requestPermissionsAsync: jest.fn(async () => ({ granted: false })), Recording: function Recording() {} },
    Video: React.forwardRef((props, ref) => React.createElement("Video", props)),
    ResizeMode: { CONTAIN: "contain", COVER: "cover", STRETCH: "stretch" },
    InterruptionModeIOS: {}, InterruptionModeAndroid: {},
  };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : () => null) }));
jest.mock("react-native-safe-area-context", () => {
  const React = require("react");
  const insets = { top: 47, bottom: 34, left: 0, right: 0 };
  return {
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    SafeAreaView: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaProvider: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaInsetsContext: React.createContext(insets),
    initialWindowMetrics: { insets, frame: { x: 0, y: 0, width: 390, height: 844 } },
  };
});
jest.mock("expo-router", () => {
  const React = require("react");
  const router = {
    push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), setParams: jest.fn(),
    dismiss: jest.fn(), dismissAll: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true, canDismiss: () => false,
  };
  const navigation = {
    setOptions: jest.fn(), addListener: () => () => {}, removeListener: jest.fn(), goBack: jest.fn(),
    navigate: jest.fn(), dispatch: jest.fn(), isFocused: () => true, getParent: () => null, getState: () => ({ routes: [], index: 0 }),
    canGoBack: () => true, popToTop: jest.fn(), reset: jest.fn(),
  };
  const Passthrough = ({ children }) => React.createElement(React.Fragment, null, children ?? null);
  const Navigator = Object.assign(Passthrough, { Screen: () => null, Protected: Passthrough });
  return {
    __esModule: true,
    router,
    useRouter: () => router,
    useNavigation: () => navigation,
    useLocalSearchParams: () => ({}),
    useGlobalSearchParams: () => ({}),
    useSearchParams: () => ({}),
    useSegments: () => [],
    usePathname: () => "/",
    useRootNavigationState: () => ({ key: "root" }),
    useFocusEffect: (cb) => React.useEffect(() => cb(), []), // eslint-disable-line react-hooks/exhaustive-deps
    useIsFocused: () => true,
    Redirect: () => null,
    Link: Passthrough,
    Stack: Navigator,
    Tabs: Navigator,
    Slot: Passthrough,
  };
});
jest.mock("@react-navigation/native", () => {
  const actual = jest.requireActual("@react-navigation/native");
  const React = require("react");
  return {
    ...actual,
    useNavigation: () => ({ setOptions: jest.fn(), addListener: () => () => {}, goBack: jest.fn(), navigate: jest.fn(), isFocused: () => true, getParent: () => null }),
    useIsFocused: () => true,
    useFocusEffect: (cb) => React.useEffect(() => cb(), []), // eslint-disable-line react-hooks/exhaustive-deps
    useRoute: () => ({ params: {} }),
  };
});
jest.mock("react-native-maps", () => {
  const React = require("react");
  const MapView = React.forwardRef((props, ref) => React.createElement("MapView", props, props.children));
  const Stub = (name) => (props) => React.createElement(name, props, props.children);
  return { __esModule: true, default: MapView, Marker: Stub("Marker"), Polyline: Stub("Polyline"), Circle: Stub("Circle"), Callout: Stub("Callout"), PROVIDER_DEFAULT: null, PROVIDER_GOOGLE: "google" };
});
jest.mock("@react-native-community/datetimepicker", () => {
  const React = require("react");
  return { __esModule: true, default: (props) => React.createElement("DateTimePicker", props), DateTimePickerAndroid: { open: jest.fn(), dismiss: jest.fn() } };
});

// ── fake API ─────────────────────────────────────────────────────────────────────────────────────
const PET = { id: 2, name: "Mango", breed: "Mixed", species: "dog", owner_user_id: 10, access_role: "owner", birth_date: "2022-03-01", photo_url: null };
const PROFILE = { id: 10, username: "tester", display_name: "Tester", auth_user_id: 1 };
let STATE = "empty";
const never = new Promise(() => {});
function respond(status, body) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => "application/json" },
    json: async () => body,
    text: async () => JSON.stringify(body),
    blob: async () => ({}),
    clone() { return this; },
  });
}
function fakeFetch(input) {
  const url = typeof input === "string" ? input : input?.url || "";
  if (STATE === "loading") return never;
  if (STATE === "error") return respond(500, { error: "Server error" });
  if (STATE === "signedOut") return respond(401, { error: "Unauthorized" });
  if (STATE === "pet") {
    if (/\/api\/pets(\?|$)/.test(url)) return respond(200, { pets: [PET] });
    if (/\/api\/user-profile/.test(url)) return respond(200, { profile: PROFILE, user: PROFILE });
  }
  return respond(200, {});
}

// ── screens ──────────────────────────────────────────────────────────────────────────────────────
const APP_DIR = path.join(__dirname, "..", "app");
function routeFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...routeFiles(full));
    else if (/\.(jsx|tsx|js)$/.test(entry.name) && !/\.test\./.test(entry.name) && !/^_layout\./.test(entry.name) && entry.name !== "tabsConfig.js") {
      out.push(path.relative(APP_DIR, full));
    }
  }
  return out.sort();
}
// Screens that cannot be rendered under Jest, with the reason. Keep this list short and explained.
const NOT_RENDERABLE = {
  // The "Anything" platform's dev 404 page: pulls the ESM-only `serialize-error`, which Jest's CommonJS
  // transform cannot load. It is not reachable from the app's navigation.
  "+not-found.tsx": "ESM-only dependency (serialize-error) under Jest",
};
export const SCREENS = routeFiles(APP_DIR).filter((f) => !NOT_RENDERABLE[f]);
const STATES = ["loading", "empty", "error", "pet", "signedOut"];

class Catch extends React.Component {
  componentDidCatch(error) {
    this.props.onError(error);
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  state = { failed: false };
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

// Modals and sheets under src/components (rendered OPEN with only generic props: no pet, no routine).
const COMPONENTS_DIR = path.join(__dirname, "..", "components");
function modalFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...modalFiles(full));
    else if (/(Modal|Sheet)\.jsx$/.test(entry.name)) out.push(path.relative(COMPONENTS_DIR, full));
  }
  return out.sort();
}
export const MODALS = modalFiles(COMPONENTS_DIR);
const MODAL_PROPS = {
  visible: true, open: true, isVisible: true,
  onClose: () => {}, onSave: () => {}, onDismiss: () => {}, onSubmit: () => {}, onSuccess: () => {}, onDone: () => {},
  editingRoutine: null, pet: null, petId: null,
};

// Renders shard `index` (1-based) of `total` of the MODALS, on iOS and Android.
export function runModalShard(index, total) {
  runFiles(MODALS.filter((_, i) => i % total === index - 1), COMPONENTS_DIR, MODAL_PROPS, MODALS.length, 40);
}

// Renders shard `index` (1-based) of `total` of the route SCREENS, on iOS and Android.
export function runSmokeShard(index, total) {
  runFiles(SCREENS.filter((_, i) => i % total === index - 1), APP_DIR, {}, SCREENS.length, 60);
}

function runFiles(mine, baseDir, props, allCount, minCount) {
  const originalOS = Platform.OS;
  let spies = [];
  beforeAll(() => {
    global.fetch = jest.fn(fakeFetch);
  });
  beforeEach(() => {
    spies = ["error", "warn", "log", "info"].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
  });
  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
    Platform.OS = originalOS;
  });

  it("this shard has screens", () => {
    expect(allCount).toBeGreaterThan(minCount);
    expect(mine.length).toBeGreaterThan(0);
  });

  describe.each(["ios", "android"])("%s", (os) => {
    it.each(mine)("%s renders in every state without throwing", async (file) => {
      Platform.OS = os;
      const mod = require(path.join(baseDir, file));
      const Screen = mod.default;
      if (typeof Screen !== "function" && typeof Screen?.render !== "function") return; // not a component
      const failures = [];
      for (const state of STATES) {
        STATE = state;
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
        let screen;
        try {
          screen = render(
            <QueryClientProvider client={qc}>
              <Catch onError={(e) => failures.push(`${state}: ${e?.message || e}`)}>
                <Screen {...props} />
              </Catch>
            </QueryClientProvider>,
          );
          await act(async () => {
            for (let i = 0; i < 6; i += 1) await Promise.resolve();
          });
        } catch (e) {
          failures.push(`${state}: ${e?.message || e}`);
        } finally {
          screen?.unmount();
          qc.clear();
        }
      }
      expect(failures).toEqual([]);
    }, 60000); // the first screen of a shard loads a large module graph; a cold CI cache took > 5 s
  });
}
