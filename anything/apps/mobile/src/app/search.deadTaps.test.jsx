// Dead-tap guard for Search & Discover: every result a person can see must be a button, and pressing it must push to
// a route that really exists in src/app with no empty/undefined params. A row that renders but does nothing (the
// "Santiago Lico" owner row that never opened Shadow's profile) fails here before it reaches users, on iOS and Android
// alike (the rows are plain TouchableOpacity, no platform branch).

import fs from "fs";
import path from "path";
import React from "react";
import { Platform } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

let mockDiscover;
let mockSearch;
const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush, replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useSearch", () => ({ useDebouncedValue: (v) => v, useSearch: () => mockSearch }));
jest.mock("@/hooks/useDiscover", () => ({ useDiscover: () => mockDiscover }));

import SearchScreen from "./search";

const APP_DIR = __dirname;
// "/pet-profile" → src/app/pet-profile.jsx; "/service/provider" → src/app/service/provider.jsx; "/(tabs)" → (tabs)/index.
function routeExists(pathname) {
  const rel = pathname.replace(/^\//, "");
  const candidates = [rel, path.join(rel, "index")].flatMap((base) =>
    [".jsx", ".tsx", ".js", ".ts"].map((ext) => path.join(APP_DIR, base + ext)),
  );
  return candidates.some((f) => fs.existsSync(f));
}

// Shapes match GET /api/search and GET /api/discover (web/src/app/api/search|discover/route.js).
const SANTIAGO = {
  id: 7,
  username: "slico",
  full_name: "Santiago Lico",
  avatar_url: null,
  pets: [{ id: 31, name: "Shadow", avatar_url: null, species: "cat" }],
};
const MULTI_PET_OWNER = {
  id: 8,
  username: "ana",
  full_name: "Ana Lico",
  avatar_url: null,
  pets: [
    { id: 41, name: "Luna", avatar_url: null, species: "dog" },
    { id: 42, name: "Mishi", avatar_url: null, species: "cat" },
  ],
};
const NO_PET_OWNER = { id: 9, username: "leo", full_name: "Leo Lico", avatar_url: null, pets: [] };
const SEARCH_DATA = {
  pets: [{ id: 31, name: "Shadow", handle: "shadow", avatar_url: null, species: "cat", breed: null }],
  owners: [SANTIAGO, MULTI_PET_OWNER, NO_PET_OWNER],
  providers: [{ id: 3, slug: "lico-vet", name: "Lico Vet", provider_type: "vet", logo_url: null }],
};
const DISCOVER_DATA = {
  profiles: [{ id: 31, name: "Shadow", breed: null, owner_name: "Santiago Lico", paws: 1, barks: 0 }],
  moments: [{ id: 5, pet_id: 31, image_url: "x", caption: "Nap", pet_name: "Shadow", locked: false }],
};

const RESULT_TEST_IDS = ["search-pet", "search-owner", "search-owner-pet", "search-provider"];
const DISCOVER_TEST_IDS = ["discover-profile", "discover-moment"];

// Params a screen treats as optional (chat falls back to an initial when there's no avatar).
const OPTIONAL_PARAMS = new Set(["otherAvatar"]);

function expectValidPush(call, label) {
  const [{ pathname, params }] = call;
  expect({ label, pathname, exists: routeExists(pathname) }).toEqual({ label, pathname, exists: true });
  for (const [k, v] of Object.entries(params ?? {})) {
    expect({ label, param: k, ok: v !== undefined && v !== null && v !== "undefined" && (v !== "" || OPTIONAL_PARAMS.has(k)) }).toEqual({
      label,
      param: k,
      ok: true,
    });
  }
}

async function typeQuery(utils, q) {
  await act(async () => {
    fireEvent.changeText(utils.getByLabelText("Search pets, breeds, owners, or businesses…"), q);
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  mockPush.mockReset();
  // Each press lands a second after the last, so the double-tap guard (useGuardedRouter) never swallows the
  // audit's back-to-back presses of rows that open the same pet (Shadow is both a pet and Santiago's pet).
  let clock = 1_000_000;
  jest.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  mockDiscover = { data: DISCOVER_DATA, isLoading: false };
  mockSearch = { data: SEARCH_DATA, isLoading: false };
});

describe.each(["ios", "android"])("on %s", (os) => {
  const realOS = Platform.OS;
  beforeAll(() => {
    Platform.OS = os;
  });
  afterAll(() => {
    Platform.OS = realOS;
  });

  test("every Discover result is a button that opens a real screen", () => {
    const utils = render(<SearchScreen />);
    for (const id of DISCOVER_TEST_IDS) {
      const rows = utils.queryAllByTestId(id);
      expect({ id, count: rows.length > 0 }).toEqual({ id, count: true });
      for (const row of rows) {
        expect(row.props.accessibilityRole).toBe("button");
        mockPush.mockReset();
        fireEvent.press(row);
        expect({ id, pushed: mockPush.mock.calls.length }).toEqual({ id, pushed: 1 });
        expectValidPush(mockPush.mock.calls[0], id);
      }
    }
  });

  test("every Search result (pets, pet parents, businesses) is a button that opens a real screen", async () => {
    const utils = render(<SearchScreen />);
    await typeQuery(utils, "lico");
    // Open the multi-pet owner first so its pet rows exist too.
    fireEvent.press(utils.getByText("Ana Lico"));
    expect(mockPush).not.toHaveBeenCalled();

    for (const id of RESULT_TEST_IDS) {
      const rows = utils.queryAllByTestId(id);
      expect({ id, count: rows.length > 0 }).toEqual({ id, count: true });
    }
    const all = RESULT_TEST_IDS.flatMap((id) => utils.queryAllByTestId(id).map((row) => [id, row]));
    for (const [id, row] of all) {
      expect({ id, role: row.props.accessibilityRole }).toEqual({ id, role: "button" });
    }
    // Every row except the expandable owner navigates on press.
    for (const [id, row] of all) {
      if (row.props.accessibilityState?.expanded !== undefined) continue;
      mockPush.mockReset();
      fireEvent.press(row);
      expect({ id, pushed: mockPush.mock.calls.length }).toEqual({ id, pushed: 1 });
      expectValidPush(mockPush.mock.calls[0], id);
    }
  });

  test("tapping an owner with one pet (Santiago Lico → Shadow the cat) opens that pet's profile", async () => {
    const utils = render(<SearchScreen />);
    await typeQuery(utils, "lico");
    // The owner row names their pet, so it's clear what the tap opens.
    expect(utils.getAllByText("Shadow").length).toBeGreaterThanOrEqual(2);
    fireEvent.press(utils.getByText("Santiago Lico"));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "31" } });
  });

  test("tapping an owner with several pets lists them; each opens its own profile", async () => {
    const utils = render(<SearchScreen />);
    await typeQuery(utils, "lico");
    expect(utils.queryAllByTestId("search-owner-pet")).toHaveLength(0);
    fireEvent.press(utils.getByText("Ana Lico"));
    const petRows = utils.getAllByTestId("search-owner-pet");
    expect(petRows).toHaveLength(2);
    fireEvent.press(petRows[1]);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "42" } });
    // Tapping the owner again collapses the list.
    fireEvent.press(utils.getByText("Ana Lico"));
    expect(utils.queryAllByTestId("search-owner-pet")).toHaveLength(0);
  });

  test("an owner with no pet yet says so and opens a chat instead of doing nothing", async () => {
    const utils = render(<SearchScreen />);
    await typeQuery(utils, "lico");
    expect(utils.getByText("No pets yet · tap to message")).toBeTruthy();
    fireEvent.press(utils.getByText("Leo Lico"));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/chat",
      params: { otherUserId: "9", otherName: "Leo Lico", otherAvatar: "" },
    });
  });
});
