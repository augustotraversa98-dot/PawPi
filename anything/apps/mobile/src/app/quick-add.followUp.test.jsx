// Quick add follow-up conversation: one question at a time, chips and spoken answers fill the cards, "which days",
// "repeats or a single dose", the vet offer, and the Voice tab's Conversación / Nota de voz (Review runs by itself).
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

const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let proposal;
let posts;

beforeEach(() => {
  // Thursday 10 December 2026, morning.
  jest.useFakeTimers({ now: new Date(2026, 11, 10, 8, 0, 0), advanceTimers: true });
  jest.clearAllMocks();
  global.__lang = "es";
  mockEnabled = true;
  mockOnline = true;
  mockPet = { id: 7, name: "Mango", species: "dog", access_role: "owner" };
  mockPets = undefined;
  mockParams = {};
  posts = [];
  mockAddRoutine.mockResolvedValue({});
  global.fetch = jest.fn(async (url, init) => {
    if (url === "/api/smart-entry/parse") return answer(proposal);
    if (url === "/api/me/behaviour") return answer(null, 204);
    posts.push([url, JSON.parse(init.body)]);
    if (url === "/api/smart-entry/answer") return answer({ value: "2026-12-01" });
    return answer({}, 201);
  });
});
afterEach(() => jest.useRealTimers());
afterAll(() => delete global.__lang);

const press = async (screen, testID) => {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
};
async function toReview(screen, text) {
  fireEvent.changeText(screen.getByTestId("quick-add-text"), text);
  await press(screen, "quick-add-review");
  await waitFor(() => screen.getByTestId("quick-add-save"));
}
const checked = (screen, id) => screen.getByTestId(`check-${id}`).props.accessibilityState.checked;
const question = (screen) => screen.queryByTestId("follow-up-question")?.props.children ?? null;

describe("esta semana Mango corrió", () => {
  beforeEach(() => {
    proposal = {
      items: [
        { id: "i1", type: "health_log", fields: { log_kind: "walk", date: "2026-12-07", end_date: "2026-12-10" }, source_quote: "esta semana Mango corrió", confidence: "high", missing: ["days"], ask_days: true, period_days: 4 },
      ],
      questions: [{ item_id: "i1", field: "days", text: "¿Qué días corrió Mango?" }],
    };
  });

  it("asks which days with a chip per day; picking Tue and Thu logs those two days only", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "esta semana Mango corrió");
    expect(question(screen)).toBe("¿Qué días corrió Mango?");
    expect(screen.getByTestId("follow-up-chip-2026-12-07")).toBeTruthy();
    expect(checked(screen, "i1")).toBe(false);
    await press(screen, "follow-up-chip-2026-12-08");
    await press(screen, "follow-up-chip-2026-12-10");
    await press(screen, "follow-up-confirm-days");
    expect(question(screen)).toBeNull();
    expect(checked(screen, "i1")).toBe(true);
    expect(screen.getByTestId("days-i1")).toBeTruthy();
    await press(screen, "quick-add-save");
    await waitFor(() => expect(posts.filter(([url]) => url === "/api/health/walk-logs")).toHaveLength(2));
    const days = posts.filter(([url]) => url === "/api/health/walk-logs").map(([, body]) => new Date(body.startTime).getDate());
    expect(days).toEqual([8, 10]);
  });

  it("a spoken or typed answer the phone can read ('el lunes y hoy') needs no server call", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "esta semana Mango corrió");
    // The days question has chips; typing goes through the same reader as a spoken take.
    const { readAnswerLocally, chipsFor } = require("@/utils/smartEntry/followUp");
    const draft = { id: "i1", type: "health_log", fields: proposal.items[0].fields, askDays: true };
    const chips = chipsFor(proposal.questions[0], draft, { today: "2026-12-10" });
    expect(readAnswerLocally("el lunes y hoy", proposal.questions[0], draft, { today: "2026-12-10", chips })).toEqual(["2026-12-07", "2026-12-10"]);
    expect(posts.filter(([url]) => url === "/api/smart-entry/answer")).toEqual([]);
  });
});

describe("le dimos la antirrábica, volver a dar dentro de 6 meses", () => {
  beforeEach(() => {
    proposal = {
      items: [
        { id: "i1", type: "vaccination", fields: { name: "antirrábica" }, source_quote: "le dimos la antirrábica", confidence: "high", missing: ["date_given"] },
        { id: "i1-s", type: "reminder", fields: { title: "antirrábica", care_type: "vaccine", next_due: "2027-06-10", repeat: "yearly" }, source_quote: "le dimos la antirrábica", confidence: "high", missing: [], suggested: true, basis: "owner_said", linked_to: "i1", offer: "book_vet", confirm_repeat: true },
      ],
      questions: [
        { item_id: "i1", field: "date_given", text: "¿Cuándo se aplicó?" },
        { item_id: "i1-s", field: "repeat", text: "¿Se repite o es una sola dosis?" },
      ],
    };
  });

  it("asks the date (Ayer), then whether it repeats; 'cada año' keeps the reminder 6 months out", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "le dimos la antirrábica, volver a dar dentro de 6 meses");
    expect(question(screen)).toBe("¿Cuándo se aplicó?");
    await press(screen, "follow-up-chip-yesterday");
    expect(question(screen)).toBe("¿Se repite o es una sola dosis?");
    expect(checked(screen, "i1")).toBe(true);
    expect(checked(screen, "i1-s")).toBe(false); // not until the owner says how often
    await press(screen, "follow-up-chip-yearly");
    expect(question(screen)).toBeNull();
    expect(checked(screen, "i1-s")).toBe(true);
    await press(screen, "quick-add-save");
    await waitFor(() => expect(mockAddRoutine).toHaveBeenCalledTimes(1));
    expect(posts.find(([url]) => url === "/api/pet-vaccinations")[1]).toMatchObject({ dateGiven: "2026-12-09" });
    expect(mockAddRoutine.mock.calls[0][0].medicalCareItems[0]).toMatchObject({ nextDue: "2027-06-10", frequency: "yearly" });
  });

  it("'Única vez': one reminder on that day, and the date also stays on the vaccine as its next dose", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "le dimos la antirrábica, volver a dar dentro de 6 meses");
    await press(screen, "follow-up-chip-yesterday");
    await press(screen, "follow-up-chip-once");
    expect(screen.getByTestId("check-i1-s").props.accessibilityState.disabled).toBe(false);
    await press(screen, "quick-add-save");
    await waitFor(() => expect(posts.find(([url]) => url === "/api/pet-vaccinations")).toBeTruthy());
    expect(posts.find(([url]) => url === "/api/pet-vaccinations")[1]).toMatchObject({ expiresOn: "2027-06-10" });
    await waitFor(() => expect(mockAddRoutine).toHaveBeenCalledTimes(1));
    expect(mockAddRoutine.mock.calls[0][0].medicalCareItems[0]).toMatchObject({ nextDue: "2027-06-10", frequency: "one_time" });
  });

  it("offers to look for a vet visit (the search opens; nothing is booked)", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "le dimos la antirrábica, volver a dar dentro de 6 meses");
    await press(screen, "book-vet-i1-s");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "veterinario vacunación", all: "1" } });
  });

  it("an answer the phone cannot read goes to /answer and fills the field", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "le dimos la antirrábica");
    // "Otra fecha" uses the date picker; a typed answer is not offered for dates, so this goes through the spoken path.
    const { requestAnswer } = require("@/utils/smartEntry/api");
    const result = await requestAnswer({ field: "date_given", question: "¿Cuándo se aplicó?", text: "el primero de diciembre", locale: "es", today: "2026-12-10" });
    expect(result).toEqual({ ok: true, value: "2026-12-01" });
    expect(posts.find(([url]) => url === "/api/smart-entry/answer")[1]).toMatchObject({ field: "date_given", text: "el primero de diciembre", today: "2026-12-10" });
  });

  it("skipping a question moves on and keeps the card's own fields to fill", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "le dimos la antirrábica");
    await press(screen, "follow-up-skip");
    expect(question(screen)).toBe("¿Se repite o es una sola dosis?");
    expect(screen.getByTestId("missing-i1")).toBeTruthy();
  });
});

describe("from the Voice tab: Conversación (?conversation=1) and Nota de voz (?review=1)", () => {
  const weight = {
    items: [{ id: "i1", type: "weight", fields: { weight: 12.4, weight_unit: "kg", date: "2026-12-10" }, source_quote: "Mango pesa 12,4 kg", confidence: "high", missing: [] }],
    questions: [],
  };
  const parses = () => global.fetch.mock.calls.filter(([url]) => url === "/api/smart-entry/parse");

  it("conversation, nothing missing: Review runs by itself, PawPi says what it noted and the full form opens", async () => {
    proposal = weight;
    mockParams = { text: "Mango pesa 12,4 kg", conversation: "1" };
    const screen = render(<QuickAddScreen />);
    await waitFor(() => screen.getByTestId("quick-add-save"));
    expect(parses()).toHaveLength(1);
    expect(JSON.parse(parses()[0][1].body).input).toBe("voice");
    await waitFor(() => screen.getByTestId("quick-add-talk-line"));
    expect(screen.getByText("Anoté 1 cosa. Listo, eso es todo. Revisá el formulario y guardalo, o dejalo como borrador.")).toBeTruthy();
    expect(screen.getByTestId("i1-weight")).toBeTruthy();
    // Not now: it stays a draft on the Voice tab.
    expect(screen.getByTestId("quick-add-save-draft")).toBeTruthy();
  });

  it("conversation with a question: a short summary while PawPi asks, then the full form", async () => {
    proposal = {
      items: [
        { id: "i1", type: "health_log", fields: { log_kind: "walk", date: "2026-12-07", end_date: "2026-12-10" }, source_quote: "esta semana Mango corrió", confidence: "high", missing: ["days"], ask_days: true, period_days: 4 },
      ],
      questions: [{ item_id: "i1", field: "days", text: "¿Qué días corrió Mango?" }],
    };
    mockParams = { text: "esta semana Mango corrió", conversation: "1" };
    const screen = render(<QuickAddScreen />);
    await waitFor(() => screen.getByTestId("quick-add-save"));
    expect(question(screen)).toBe("¿Qué días corrió Mango?");
    expect(screen.queryByTestId("quick-add-talk-line")).toBeNull();
    expect(screen.getByTestId("summary-i1")).toBeTruthy();
    await press(screen, "follow-up-all-days");
    expect(question(screen)).toBeNull();
    await waitFor(() => screen.getByTestId("quick-add-talk-line"));
    expect(screen.getByText("Listo, eso es todo. Revisá el formulario y guardalo, o dejalo como borrador.")).toBeTruthy();
    expect(screen.queryByTestId("summary-i1")).toBeNull();
  });

  it("older links (?talk=1) are a conversation too", async () => {
    proposal = weight;
    mockParams = { text: "Mango pesa 12,4 kg", talk: "1" };
    const screen = render(<QuickAddScreen />);
    await waitFor(() => screen.getByTestId("quick-add-talk-line"));
    expect(parses()).toHaveLength(1);
  });

  it("voice note (?review=1): Review runs by itself and the full form shows, with no spoken lines", async () => {
    proposal = weight;
    mockParams = { text: "Mango pesa 12,4 kg", review: "1" };
    const screen = render(<QuickAddScreen />);
    await waitFor(() => screen.getByTestId("quick-add-save"));
    expect(parses()).toHaveLength(1);
    expect(screen.getByTestId("i1-weight")).toBeTruthy();
    expect(screen.queryByTestId("quick-add-talk-line")).toBeNull();
  });

  it("with just the words, nothing is sent until Review", async () => {
    proposal = weight;
    mockParams = { text: "Mango pesa 12,4 kg" };
    const screen = render(<QuickAddScreen />);
    await act(async () => {});
    expect(parses()).toHaveLength(0);
    expect(screen.getByTestId("quick-add-review")).toBeTruthy();
  });
});

describe("drafts: nothing said is lost", () => {
  const AsyncStorageModule = require("@react-native-async-storage/async-storage");
  const AsyncStorage = AsyncStorageModule.default ?? AsyncStorageModule;
  const { readEntries, saveEntry } = require("@/utils/smartEntry/drafts");
  beforeEach(async () => {
    await AsyncStorage.clear();
    proposal = {
      items: [{ id: "i1", type: "weight", fields: { weight: 12.4, weight_unit: "kg", date: "2026-12-10" }, source_quote: "Mango pesa 12,4 kg", confidence: "high", missing: [] }],
      questions: [],
    };
  });

  it("the sentence and the review are kept as a draft, and move to the history once saved", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "Mango pesa 12,4 kg");
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    await waitFor(async () => expect((await readEntries(3))[0]).toMatchObject({ status: "draft", text: "Mango pesa 12,4 kg" }));
    expect((await readEntries(3))[0].review.drafts).toHaveLength(1);
    await press(screen, "quick-add-save");
    await waitFor(() => screen.getByTestId("quick-add-done"));
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    await waitFor(async () => expect((await readEntries(3))[0]).toMatchObject({ status: "submitted", savedIds: ["i1"] }));
  });

  it("?draft=… puts the review back, and what was already saved is never sent again", async () => {
    await saveEntry(3, {
      id: "qa-x",
      status: "draft",
      text: "Mango pesa 12,4 kg",
      savedIds: [],
      review: { petId: 7, today: "2026-12-10", locale: "es", spoken: false, questions: [], drafts: [{ id: "i1", type: "weight", fields: { weight: "12,4", weight_unit: "kg", date: "2026-12-10" }, quote: "Mango pesa 12,4 kg", confidence: "high", selected: true, petId: 7 }] },
    });
    mockParams = { draft: "qa-x" };
    const screen = render(<QuickAddScreen />);
    await waitFor(() => screen.getByTestId("quick-add-save"));
    expect(global.fetch.mock.calls.filter(([url]) => url === "/api/smart-entry/parse")).toHaveLength(0);
    expect(screen.getByTestId("check-i1").props.accessibilityState.checked).toBe(true);
  });
});

describe("ya está cargado (duplicate)", () => {
  beforeEach(() => {
    proposal = {
      items: [
        {
          id: "i1",
          type: "vaccination",
          fields: { name: "antirrábica", date_given: "2026-12-09" },
          source_quote: "ayer le dimos la antirrábica",
          confidence: "high",
          missing: [],
          duplicate: { record_id: 41, name: "Antirrábica", date: "2026-12-09", by: "Ana", by_you: false, can_update: true },
        },
      ],
      questions: [{ item_id: "i1", field: "duplicate", text: "Ana ya cargó Antirrábica el 09/12/2026. ¿Lo salteo, guardo otro o actualizo el que ya está?" }],
    };
  });

  it("asks first, starts unticked; 'Actualizar' saves over the record on file with a PATCH", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "ayer le dimos la antirrábica");
    expect(question(screen)).toMatch(/^Ana ya cargó Antirrábica/);
    expect(checked(screen, "i1")).toBe(false);
    await press(screen, "follow-up-chip-duplicate-update");
    expect(question(screen)).toBeNull();
    expect(checked(screen, "i1")).toBe(true);
    await press(screen, "quick-add-save");
    await waitFor(() => expect(posts.length).toBe(1));
    expect(posts[0][0]).toBe("/api/pet-vaccinations");
    expect(posts[0][1]).toMatchObject({ id: 41, dateGiven: "2026-12-09" });
    const call = global.fetch.mock.calls.find(([url]) => url === "/api/pet-vaccinations");
    expect(call[1].method).toBe("PATCH");
  });

  it("'Saltear' leaves it unticked and nothing is saved", async () => {
    const screen = render(<QuickAddScreen />);
    await toReview(screen, "ayer le dimos la antirrábica");
    await press(screen, "follow-up-chip-duplicate-skip");
    expect(question(screen)).toBeNull();
    expect(checked(screen, "i1")).toBe(false);
  });
});

describe("¿qué podés hacer?", () => {
  beforeEach(() => {
    proposal = {
      items: [{ id: "i1", type: "unsupported", fields: { summary: "qué podés hacer", reason: "help" }, source_quote: "qué podés hacer", confidence: "high", missing: [] }],
      questions: [],
    };
    const base = global.fetch;
    global.fetch = jest.fn(async (url, init) => {
      if (String(url).startsWith("/api/smart-entry/known")) return answer({ topics: { rabies: { known: false } } });
      return base(url, init);
    });
  });

  it("answers with what it can do for the pet, what is missing, and three ways to start", async () => {
    const screen = render(<QuickAddScreen />);
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "¿qué podés hacer?");
    await press(screen, "quick-add-review");
    await waitFor(() => screen.getByTestId("quick-add-help"));
    expect(screen.queryByTestId("quick-add-save")).toBeNull();
    expect(screen.getByTestId("quick-add-help-complete")).toBeTruthy();
    expect(screen.getByTestId("quick-add-help-records")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("quick-add-help-text").props.children).toMatch(/A la ficha de Mango todavía le falta/));
    await press(screen, "quick-add-help-records");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/(tabs)/health", params: { section: "vet-record" } });
  });

  it("'Crear un recordatorio' starts the sentence in the box", async () => {
    const screen = render(<QuickAddScreen />);
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "¿qué podés hacer?");
    await press(screen, "quick-add-review");
    await waitFor(() => screen.getByTestId("quick-add-help"));
    await press(screen, "quick-add-help-reminder");
    expect(screen.queryByTestId("quick-add-help")).toBeNull();
    expect(screen.getByTestId("quick-add-text").props.value).toBe("Recordame ");
  });
});

describe("¿qué vacunas necesita?", () => {
  beforeEach(() => {
    proposal = {
      items: [{ id: "i1", type: "unsupported", fields: { summary: "qué vacunas necesita", reason: "vaccines" }, source_quote: "qué vacunas necesita", confidence: "high", missing: [] }],
      questions: [],
    };
    const base = global.fetch;
    global.fetch = jest.fn(async (url, init) => {
      if (String(url).startsWith("/api/smart-entry/known")) {
        return answer({ topics: { rabies: { known: true, last: "2025-11-01", due: null }, core_vaccine: { known: false } } });
      }
      if (String(url).startsWith("/api/services/available")) {
        return answer({ items: [{ id: 5, slug: "vet-palermo", name: "Vet Palermo", time_zone: "America/Argentina/Buenos_Aires", next_slots: [{ start: "2026-12-11T13:30:00Z" }] }] });
      }
      return base(url, init);
    });
  });

  it("says what the law requires, where the pet stands, to check with the vet, and offers a vet with a free slot", async () => {
    const screen = render(<QuickAddScreen />);
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "¿qué vacunas necesita Mango?");
    await press(screen, "quick-add-review");
    await waitFor(() => screen.getByTestId("quick-add-vaccines"));
    expect(screen.getByTestId("quick-add-vaccines-find-vet")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("quick-add-vaccines-text").props.children).toMatch(/Antirrábica: vencida desde el/));
    const said = screen.getByTestId("quick-add-vaccines-text").props.children;
    expect(said).toMatch(/obligatoria por ley \(Ley 22\.953\)/);
    expect(said).toMatch(/Quíntuple\/séxtuple: todavía no está en la ficha de Mango\./);
    expect(said).toMatch(/Confirmá siempre con tu veterinario/);
    await press(screen, "quick-add-vaccines-find-vet");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "veterinario vacunación", all: "1" } });
  });

  it("shows vets with a free slot this week; tapping one opens its page to choose and confirm (nothing booked here)", async () => {
    const screen = render(<QuickAddScreen />);
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "¿qué vacunas necesita Mango?");
    await press(screen, "quick-add-review");
    await waitFor(() => screen.getByTestId("vet-slot-vet-palermo"));
    const call = global.fetch.mock.calls.find(([url]) => String(url).startsWith("/api/services/available"));
    expect(call[0]).toMatch(/category=vet/);
    expect(call[0]).toMatch(/to=2026-12-17/);
    await press(screen, "vet-slot-vet-palermo");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/provider", params: { slug: "vet-palermo" } });
    expect(global.fetch.mock.calls.some(([url]) => /\/book/.test(String(url)))).toBe(false);
  });
});
