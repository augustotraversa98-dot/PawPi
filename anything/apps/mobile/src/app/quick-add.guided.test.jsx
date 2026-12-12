// Guided Quick add, made personal: greets the person and the pet by name, says what is already on file (what the owner filled
// in before sharing the pet with a code), asks only what is missing, re-asks an overdue vaccine, and sets a reminder in one tap.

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
  useSmartEntryInfo: () => ({ enabled: mockEnabled, voice: false, voiceProvider: null, maxSeconds: 60, speak: false }),
}));
jest.mock("@/utils/connectivity", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (select) => select({ auth: { user: { id: 3, name: global.__userName } } }) }));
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
let known;

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 11, 8, 0, 0), advanceTimers: true });
  jest.clearAllMocks();
  global.__lang = "es";
  global.__userName = "Augusto Traversa";
  mockEnabled = true;
  mockOnline = true;
  mockPet = { id: 7, name: "Mango", species: "dog", access_role: "family", is_shared: true, owner_display: { full_name: "Sam" } };
  mockParams = { guided: "1", joined: "1" };
  mockAddRoutine.mockResolvedValue({});
  known = {
    rabies: { known: true, last: "2025-11-01", due: "2026-11-01", reminder: false },
    core_vaccine: { known: true, last: "2026-03-01", due: "2027-03-01", reminder: false },
    deworming: { known: false },
    flea_tick: { known: true, last: "2026-12-01", due: "2027-01-01", reminder: true, product: "NexGard" },
    food: { known: true, count: 2 },
    walks: { known: false },
    weight: { known: true, value: 12.4, unit: "kg", date: "2026-12-01" },
    medications: { known: false },
    allergies: { known: true, names: ["pollo"] },
    conditions: { known: false },
  };
  global.fetch = jest.fn(async (url) => {
    if (String(url).startsWith("/api/smart-entry/known")) return answer({ topics: known });
    return answer({}, 201);
  });
});
afterEach(() => jest.useRealTimers());
afterAll(() => {
  delete global.__lang;
  delete global.__userName;
});

it("joined with a code: greets by name, says what the owner already added, and asks only what is missing", async () => {
  const screen = render(<QuickAddScreen />);
  await waitFor(() => screen.getByTestId("quick-add-guided-intro"));
  expect(global.fetch.mock.calls[0][0]).toMatch(/^\/api\/smart-entry\/known\?petId=7&today=2026-12-11$/);
  expect(screen.getByText("¡Hola Augusto! Sam ya cargó esto de Mango:")).toBeTruthy();
  expect(screen.getByTestId("quick-add-known-allergies").props.children).toContain("Alergias: pollo");
  expect(screen.getByTestId("quick-add-known-food").props.children).toContain("2 recordatorios");
  // Missing: deworming, walks, medication, conditions; the rabies vaccine is overdue, so it is asked again.
  expect(screen.getByTestId("quick-add-guided-next-up").props.children).toBe(
    "Falta: desparasitación, paseos, medicación y 1 más. ¿Lo completamos? Te pregunto de a una, respondé hablando.",
  );
  expect(screen.getByTestId("quick-add-guided-rabies")).toBeTruthy();
  expect(screen.getByText(/Vacuna antirrábica de Mango: venció el/)).toBeTruthy();
  expect(screen.getByText("Pregunta 1 de 5")).toBeTruthy();
  // No question about what is already on file.
  expect(screen.queryByTestId("quick-add-guided-food")).toBeNull();
});

it("offers a one-tap reminder for a due date that has none, and not for one that already rings", async () => {
  const screen = render(<QuickAddScreen />);
  await waitFor(() => screen.getByTestId("quick-add-guided-intro"));
  expect(screen.queryByTestId("quick-add-remind-flea_tick")).toBeNull();
  await act(async () => {
    fireEvent.press(screen.getByTestId("quick-add-remind-core_vaccine"));
  });
  expect(mockAddRoutine).toHaveBeenCalledTimes(1);
  const routine = mockAddRoutine.mock.calls[0][0];
  expect(routine).toMatchObject({ type: "medical_care", petId: 7, notificationEnabled: true });
  expect(routine.medicalCareItems[0]).toMatchObject({ type: "vaccine", name: "Vacunas principales", nextDue: "2027-03-01", frequency: "yearly" });
  await waitFor(() => screen.getByTestId("quick-add-remind-done-core_vaccine"));
});

it("everything on file: the card says so and no question is asked", async () => {
  for (const topic of Object.keys(known)) known[topic] = { known: true, count: 1 };
  const screen = render(<QuickAddScreen />);
  await waitFor(() => screen.getByTestId("quick-add-guided-done"));
  expect(screen.getByTestId("quick-add-guided-next-up").props.children).toBe("El perfil de Mango está completo. Por ahora no falta nada.");
});

it("after onboarding (not joined): 'Hi Augusto, let's talk about Mango' and every question when nothing is known", async () => {
  global.__lang = "en";
  mockParams = { guided: "1" };
  mockPet = { id: 7, name: "Mango", species: "cat", access_role: "owner" };
  global.fetch = jest.fn(async () => answer({ error: "nope" }, 500));
  const screen = render(<QuickAddScreen />);
  await waitFor(() => screen.getByTestId("quick-add-guided-intro"));
  expect(screen.getByText("Hi Augusto, let's talk about Mango.")).toBeTruthy();
  expect(screen.getByText("Question 1 of 9")).toBeTruthy();
});

it("without a usable name it still greets the pet", async () => {
  global.__lang = "en";
  global.__userName = "someone@example.com";
  mockParams = { guided: "1" };
  global.fetch = jest.fn(async () => answer({ topics: {} }));
  const screen = render(<QuickAddScreen />);
  await waitFor(() => screen.getByTestId("quick-add-guided-intro"));
  expect(screen.getByText("Let's talk about Mango.")).toBeTruthy();
});

it("onboarding's first interview (?topics=): asks only what the owner picked, rabies marked as required by law", async () => {
  global.__lang = "en";
  mockParams = { guided: "1", topics: "rabies,core_vaccine,food,walks,weight" };
  mockPet = { id: 7, name: "Mango", species: "dog", access_role: "owner" };
  global.fetch = jest.fn(async () => answer({ topics: {} }));
  const screen = render(<QuickAddScreen />);
  await waitFor(() => screen.getByTestId("quick-add-guided-intro"));
  expect(screen.getByText("Question 1 of 5")).toBeTruthy();
  expect(screen.getByText("Rabies vaccine (required by law): done? When?")).toBeTruthy();
});
