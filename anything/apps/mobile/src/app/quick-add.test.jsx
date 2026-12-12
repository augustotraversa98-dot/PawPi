// Quick add end to end on the screen: propose → review → save only what is ticked, partial failure and retry without
// duplicates, calm failure and offline states, and nothing at all while the server says "off". EN + ES.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

const mockBack = jest.fn();
const mockPush = jest.fn();
const mockInvalidate = jest.fn();
const mockAddRoutine = jest.fn();
let mockEnabled = true;
let mockOnline = true;
let mockPet;

let mockParams = {};
let mockPets;
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: mockPush }),
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));
jest.mock("react-i18next", () => {
  const mocks = {};
  return {
    useTranslation: () => {
      const lang = global.__lang || "en";
      mocks[lang] = mocks[lang] || require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation();
      return { t: mocks[lang].t, i18n: { language: lang } };
    },
  };
});
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPet }),
  usePetProfile: () => ({ data: mockPets ?? (mockPet ? [mockPet] : []) }),
}));
jest.mock("@/hooks/useSmartEntryStatus", () => ({
  useSmartEntryStatus: () => mockEnabled,
  useSmartEntryInfo: () => ({ enabled: mockEnabled, voice: false, voiceProvider: null, maxSeconds: 60 }),
}));
jest.mock("@/utils/connectivity", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (select) => select({ auth: { user: { id: 3 } } }) }));
jest.mock("@/store/routinesStore", () => ({ __esModule: true, default: { getState: () => ({ addRoutine: mockAddRoutine }) } }));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { ScrollView } = require("react-native");
  return (props) => <ScrollView {...props} />;
});
jest.mock("@/components/ui", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return {
    Button: ({ title, onPress, disabled, loading, testID }) => (
      <TouchableOpacity testID={testID} onPress={onPress} disabled={disabled || loading} accessibilityState={{ disabled: !!(disabled || loading) }}>
        <Text>{title}</Text>
      </TouchableOpacity>
    ),
  };
});
jest.mock("@/components/DateField", () => {
  const { Text } = require("react-native");
  return ({ testID, value, onChange }) => <Text testID={testID} onPress={() => onChange("2026-11-01")}>{value || "pick-date"}</Text>;
});
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return ({ testID, value, onChange }) => <Text testID={testID} onPress={() => onChange("07:15")}>{value || "pick-time"}</Text>;
});

import QuickAddScreen from "./quick-add";

const proposal = {
  applied: false,
  items: [
    { id: "i1", type: "vaccination", fields: { name: "Rabies", date_given: "2026-09-28" }, source_quote: "rabies two months ago", confidence: "high", missing: [] },
    { id: "i1-s", type: "reminder", fields: { title: "Rabies", care_type: "vaccine", next_due: "2027-09-28", repeat: "yearly" }, source_quote: "rabies two months ago", confidence: "medium", missing: [], suggested: true, basis: "typical", linked_to: "i1" },
    { id: "i2", type: "allergy", fields: { allergen: "chicken" }, source_quote: "allergic to chicken", confidence: "low", missing: [] },
    { id: "i3", type: "vaccination", fields: { name: "Sextuple" }, source_quote: "the sextuple", confidence: "high", missing: ["date_given"] },
    { id: "i4", type: "unsupported", fields: { summary: "book me a vet", reason: "not_supported" }, source_quote: "book me a vet", confidence: "high", missing: [] },
  ],
  questions: [{ item_id: "i3", field: "date_given", text: "When was it given?" }],
};

const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let posts;
let failOnce;

beforeEach(() => {
  // A fixed morning: whether a reminder date can still ring depends on the clock.
  jest.useFakeTimers({ now: new Date(2026, 10, 28, 8, 0, 0), advanceTimers: true });
  jest.clearAllMocks();
  global.__lang = "en";
  mockEnabled = true;
  mockOnline = true;
  mockPet = { id: 7, name: "Rex", species: "dog", access_role: "owner" };
  mockPets = undefined;
  mockParams = {};
  posts = [];
  failOnce = new Set();
  mockAddRoutine.mockResolvedValue({});
  global.fetch = jest.fn(async (url, init) => {
    if (url === "/api/smart-entry/parse") return answer(proposal);
    if (url === "/api/me/behaviour") return answer(null, 204);
    posts.push([url, JSON.parse(init.body)]);
    if (failOnce.delete(url)) return answer({ error: "boom" }, 500);
    return answer({}, 201);
  });
});
afterEach(() => jest.useRealTimers());
afterAll(() => delete global.__lang);

async function toReview(screen) {
  fireEvent.changeText(screen.getByTestId("quick-add-text"), "rabies two months ago, allergic to chicken");
  fireEvent.press(screen.getByTestId("quick-add-review"));
  await waitFor(() => screen.getByTestId("quick-add-save"));
}
const checked = (screen, id) => screen.getByTestId(`check-${id}`).props.accessibilityState.checked;
const press = async (screen, testID) => {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
};

it("from the Voice tab (?text=…): the box opens with what was said and nothing is sent until Review", async () => {
  mockParams = { text: "Rex ate 200 g at 8" };
  const screen = render(<QuickAddScreen />);
  expect(screen.getByTestId("quick-add-text").props.value).toBe("Rex ate 200 g at 8");
  await act(async () => {});
  expect(global.fetch.mock.calls.filter(([url]) => url === "/api/smart-entry/parse")).toHaveLength(0);
  fireEvent.press(screen.getByTestId("quick-add-review"));
  await waitFor(() => screen.getByTestId("quick-add-save"));
  const parse = global.fetch.mock.calls.find(([url]) => url === "/api/smart-entry/parse");
  expect(JSON.parse(parse[1].body).text).toBe("Rex ate 200 g at 8");
});

const searchItem = (id, quote, query = quote) => ({
  id,
  type: "unsupported",
  fields: { summary: quote, reason: "search", query },
  source_quote: quote,
  confidence: "high",
  missing: [],
});

it("Claude read only a search: the Services search opens straight away with its words, nothing to review", async () => {
  global.fetch = jest.fn(async () => answer({ applied: false, items: [searchItem("i1", "vets near me")], questions: [] }));
  const screen = render(<QuickAddScreen />);
  fireEvent.changeText(screen.getByTestId("quick-add-text"), "vets near me");
  await press(screen, "quick-add-review");
  await waitFor(() =>
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "vets near me", all: "1" } }),
  );
  expect(screen.queryByTestId("quick-add-save")).toBeNull();
});

it("Claude read something to buy: the shop search opens with its words (buying stays there, after the owner confirms)", async () => {
  const item = searchItem("i1", "quiero comprar alimento para Rex", "alimento");
  item.fields.search_kind = "product";
  global.fetch = jest.fn(async () => answer({ applied: false, items: [item], questions: [] }));
  const screen = render(<QuickAddScreen />);
  fireEvent.changeText(screen.getByTestId("quick-add-text"), "quiero comprar alimento para Rex");
  await press(screen, "quick-add-review");
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: "/shop-search", params: { q: "alimento" } }));
});

it("a search next to a record: the record is reviewed as usual and the search has its own button", async () => {
  global.fetch = jest.fn(async () =>
    answer({
      applied: false,
      items: [
        { id: "i1", type: "weight", fields: { weight: 12.4, weight_unit: "kg", date: "2026-11-28" }, source_quote: "Rex weighs 12.4 kg", confidence: "high", missing: [] },
        searchItem("i2", "busco peluquería el sábado"),
      ],
      questions: [],
    }),
  );
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  expect(screen.getByText("This sounds like a search, not something to save.")).toBeTruthy();
  expect(screen.queryByTestId("check-i2")).toBeNull();
  await press(screen, "search-i2");
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "busco peluquería el sábado", all: "1" } });
});

it("sends the sentence with the pet, language, day, time zone and species — and saves nothing by itself", async () => {
  const screen = render(<QuickAddScreen />);
  expect(screen.getByTestId("quick-add-review").props.accessibilityState.disabled).toBe(true);
  await toReview(screen);
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe("/api/smart-entry/parse");
  expect(JSON.parse(init.body)).toMatchObject({ petId: 7, locale: "en", today: "2026-11-28", species: "dog", timezone: expect.any(String) });
  expect(posts).toEqual([]);
  expect(mockAddRoutine).not.toHaveBeenCalled();
});

it("shows questions, the owner's words and the suggestion label; ticks only what is high confidence and complete", async () => {
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  // The follow-up asks one question at a time, with the likely answers as chips.
  expect(screen.getByTestId("follow-up-question").props.children).toBe("When was it given?");
  expect(screen.getByTestId("follow-up-chip-yesterday")).toBeTruthy();
  expect(screen.getAllByText("“rabies two months ago”").length).toBe(2);
  expect(screen.getByText("Suggested - typical interval, confirm with your vet")).toBeTruthy();
  expect(checked(screen, "i1")).toBe(true);
  expect(checked(screen, "i1-s")).toBe(false);
  expect(checked(screen, "i2")).toBe(false);
  expect(checked(screen, "i3")).toBe(false);
  expect(screen.getByTestId("check-i3").props.accessibilityState.disabled).toBe(true);
  expect(screen.getByTestId("missing-i3")).toBeTruthy();
  expect(screen.queryByTestId("check-i4")).toBeNull();
  expect(screen.getByText("Save 1 item")).toBeTruthy();
});

it("an item with something missing can be saved once it is filled in, with the edits", async () => {
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  fireEvent.press(screen.getByTestId("i3-date_given"));
  fireEvent.changeText(screen.getByTestId("i3-name"), "Sextuple booster");
  expect(checked(screen, "i3")).toBe(true);
  expect(screen.getByText("Save 2 items")).toBeTruthy();
  await press(screen, "quick-add-save");
  expect(posts.map(([url, body]) => [url, body.name, body.dateGiven])).toEqual([
    ["/api/pet-vaccinations", "Rabies", "2026-09-28"],
    ["/api/pet-vaccinations", "Sextuple booster", "2026-11-01"],
  ]);
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["pet-vaccinations", 7] });
  expect(screen.getByText("2 saved.")).toBeTruthy();
  // The form gives way to a summary of what was saved: no cards, no Save button left to press again.
  expect(screen.getByTestId("quick-add-summary")).toBeTruthy();
  expect(screen.getByTestId("summary-i1")).toBeTruthy();
  expect(screen.getByTestId("summary-i3")).toBeTruthy();
  expect(screen.getByText("Sextuple booster")).toBeTruthy();
  expect(screen.queryByTestId("quick-add-save")).toBeNull();
  expect(screen.queryByTestId("check-i1")).toBeNull();
  // A double tap on Done leaves once (a second back would close the screen below too).
  fireEvent.press(screen.getByTestId("quick-add-done"));
  fireEvent.press(screen.getByTestId("quick-add-done"));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it("a reminder whose date cannot ring says why and cannot be ticked", async () => {
  jest.setSystemTime(new Date(2027, 8, 28, 15, 0, 0));
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  expect(screen.getByText("Reminders ring at 9:00. Pick a later date.")).toBeTruthy();
  expect(screen.getByTestId("check-i1-s").props.accessibilityState.disabled).toBe(true);
});

it("a ticked suggestion becomes a reminder through the routines store", async () => {
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  fireEvent.press(screen.getByTestId("check-i1-s"));
  await press(screen, "quick-add-save");
  expect(mockAddRoutine).toHaveBeenCalledTimes(1);
  expect(mockAddRoutine.mock.calls[0][0]).toMatchObject({ type: "medical_care", petId: 7 });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["routines", "7"] });
});

it("partial success is reported honestly, and retry never resends what was saved", async () => {
  failOnce.add("/api/vet-record/allergies");
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  fireEvent.press(screen.getByTestId("check-i2"));
  await press(screen, "quick-add-save");
  expect(screen.getByText("1 saved, 1 failed - try again.")).toBeTruthy();
  expect(screen.getByText("Saved")).toBeTruthy();
  expect(screen.getByText("Not saved")).toBeTruthy();
  expect(screen.getByText("Save 1 item")).toBeTruthy();
  await press(screen, "quick-add-save");
  expect(posts.map(([url]) => url)).toEqual(["/api/pet-vaccinations", "/api/vet-record/allergies", "/api/vet-record/allergies"]);
  // Everything is in: the summary replaces the form and counts both.
  expect(screen.getByTestId("quick-add-summary")).toBeTruthy();
  expect(screen.getByText("2 saved.")).toBeTruthy();
});

it("after saving, reports only the KINDS kept (no names, dates or notes) for the anonymous behaviour counts", async () => {
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  await press(screen, "quick-add-save");
  const parse = global.fetch.mock.calls.find(([url]) => url === "/api/smart-entry/parse");
  expect(JSON.parse(parse[1].body)).toMatchObject({ input: "text" });
  const report = global.fetch.mock.calls.find(([url]) => url === "/api/me/behaviour");
  const body = JSON.parse(report[1].body);
  expect(body).toMatchObject({ surface: "quick_add", action: "saved", input: "text", items: [{ type: "vaccination" }] });
  expect(report[1].body).not.toMatch(/Rabies|rabies|chicken/);
});

it("a double tap on Save creates each item once, and the button is disabled while saving", async () => {
  let release;
  global.fetch.mockImplementation(async (url, init) => {
    if (url === "/api/smart-entry/parse") return answer(proposal);
    if (url === "/api/me/behaviour") return answer(null, 204);
    posts.push([url, JSON.parse(init.body)]);
    await new Promise((resolve) => (release = resolve));
    return answer({}, 201);
  });
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  fireEvent.press(screen.getByTestId("quick-add-save"));
  fireEvent.press(screen.getByTestId("quick-add-save"));
  expect(screen.getByTestId("quick-add-save").props.accessibilityState.disabled).toBe(true);
  expect(screen.getByTestId("quick-add-back").props.accessibilityState.disabled).toBe(true);
  await act(async () => release());
  expect(posts).toHaveLength(1);
});

it("after saving, starting again clears the sentence so it cannot be saved twice", async () => {
  failOnce.add("/api/vet-record/allergies");
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  fireEvent.press(screen.getByTestId("check-i2"));
  await press(screen, "quick-add-save");
  fireEvent.press(screen.getByTestId("quick-add-start-over"));
  expect(screen.getByTestId("quick-add-text").props.value).toBe("");
});

it.each([
  ["a degraded answer", () => answer({ items: [], questions: [], applied: false, degraded: true }), "failed"],
  ["a server error", () => answer({ error: "x" }, 500), "failed"],
  ["not set up", () => answer({ error: "x" }, 503), "failed"],
  ["rate limited", () => answer({}, 429), "busy"],
  ["switched off", () => answer({ disabled: true }, 404), "disabled"],
  ["nothing found", () => answer({ items: [], questions: [] }), "nothing"],
])("%s → a calm message, the text kept, no technical words", async (_label, respond, kind) => {
  global.fetch.mockImplementation(async () => respond());
  const screen = render(<QuickAddScreen />);
  fireEvent.changeText(screen.getByTestId("quick-add-text"), "hello");
  fireEvent.press(screen.getByTestId("quick-add-review"));
  await waitFor(() => screen.getByTestId(`quick-add-problem-${kind}`));
  expect(screen.getByTestId("quick-add-text").props.value).toBe("hello");
  expect(screen.queryByText(/500|503|429|404|Error:/)).toBeNull();
});

it("a network failure and being offline are calm; offline disables Review", async () => {
  global.fetch.mockImplementation(async () => Promise.reject(new TypeError("Network request failed")));
  const screen = render(<QuickAddScreen />);
  fireEvent.changeText(screen.getByTestId("quick-add-text"), "hello");
  fireEvent.press(screen.getByTestId("quick-add-review"));
  await waitFor(() => screen.getByTestId("quick-add-problem-offline"));
  expect(screen.queryByText(/Network request failed/)).toBeNull();

  mockOnline = false;
  screen.rerender(<QuickAddScreen />);
  expect(screen.getByTestId("quick-add-offline")).toBeTruthy();
  expect(screen.getByTestId("quick-add-review").props.accessibilityState.disabled).toBe(true);
});

it.each([
  ["switched off", () => (mockEnabled = false)],
  ["a caregiver", () => (mockPet = { id: 7, name: "Rex", is_shared: true, access_role: "caregiver" })],
])("%s: no input at all", (_label, arrange) => {
  arrange();
  const screen = render(<QuickAddScreen />);
  expect(screen.getByTestId("quick-add-unavailable")).toBeTruthy();
  expect(screen.queryByTestId("quick-add-text")).toBeNull();
});

it("in Spanish: voseo copy and the language sent to the server", async () => {
  global.__lang = "es";
  const screen = render(<QuickAddScreen />);
  expect(screen.getByText("Revisar")).toBeTruthy();
  fireEvent.changeText(screen.getByTestId("quick-add-text"), "le puse la antirrábica");
  fireEvent.press(screen.getByTestId("quick-add-review"));
  await waitFor(() => screen.getByTestId("quick-add-save"));
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).locale).toBe("es");
  expect(screen.getByText("Sugerencia: intervalo habitual, confirmalo con tu veterinario")).toBeTruthy();
  expect(screen.getByText("Guardar 1 ítem")).toBeTruthy();
});

it("Android back is held while items are being created, and works again after", async () => {
  const { BackHandler } = require("react-native");
  const handlers = new Set();
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((event, handler) => {
    handlers.add(handler);
    return { remove: () => handlers.delete(handler) };
  });
  let finish;
  const parse = global.fetch;
  global.fetch = jest.fn((url, init) =>
    url === "/api/smart-entry/parse" ? parse(url, init) : new Promise((resolve) => (finish = () => resolve(answer({}, 201)))),
  );
  global.__lang = "es";
  const screen = render(<QuickAddScreen />);
  await toReview(screen);
  expect(handlers.size).toBe(0);
  await press(screen, "quick-add-save");
  expect(handlers.size).toBe(1);
  expect([...handlers][0]()).toBe(true); // back consumed: the screen stays
  await act(async () => finish());
  await waitFor(() => expect(handlers.size).toBe(0));
  BackHandler.addEventListener.mockRestore();
});
