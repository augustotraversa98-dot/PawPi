// Health trackers (night run 2, area C):
//  - Pee / Vomit: a double tap on a save button POSTs ONE log (the buttons stayed live while saving),
//    and a save refreshes the Care Ring / vet-summary graph like the hook-based trackers do.
//  - Poo: a camera refused for good offers "Abrir ajustes" (was a plain alert, a dead end).
//  - Feeding countdown card / feeding issue sheet: a food log refreshes the Care Ring (Care segment).

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

const mockLangRef = { current: "en" };
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Luna" } }) }));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true })),
}));
jest.mock("@/utils/useUpload", () => {
  const hook = () => [jest.fn(async () => ({ key: "k" })), { loading: false }];
  return { __esModule: true, default: hook, useUpload: hook };
});
jest.mock("@/components/ui/PrivateImage", () => ({ __esModule: true, default: () => null }));

const mockInvalidate = jest.fn(async () => {});
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ invalidateQueries: mockInvalidate }) };
});
jest.mock("@/hooks/useHealthTracking", () => ({
  useLogPoo: () => ({ mutateAsync: jest.fn(async () => ({})), isPending: false }),
  useLogFood: () => ({ mutateAsync: jest.fn(async () => ({})), isPending: false }),
}));

import PeeTrackerModal from "./Pee/PeeTrackerModal";
import VomitTrackerModal from "./Vomit/VomitTrackerModal";
import PooTrackerModal from "./Poo/PooTrackerModal";
import FeedingCountdownCard from "./FeedingCountdownCard";
import FoodWaterTrackerModal from "./FoodWater/FoodWaterTrackerModal";

// A POST that stays in flight until the test resolves it, so a second tap lands mid-save.
let release;
const pendingFetch = () =>
  jest.fn(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ ok: true, json: async () => ({ log: { id: 1 } }) });
      }),
  );

beforeEach(() => {
  mockLangRef.current = "en";
  mockInvalidate.mockClear();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  global.alert = jest.fn();
});
afterEach(() => jest.restoreAllMocks());

const careRingCalls = () =>
  mockInvalidate.mock.calls.filter(([arg]) => arg?.queryKey?.[0] === "care-ring" && arg.queryKey[1] === 7);

test("Pee: two quick taps on 'Same as usual' save ONE log, then refresh the health graph", async () => {
  global.fetch = pendingFetch();
  const { getByText } = render(<PeeTrackerModal visible onClose={jest.fn()} />);
  const button = getByText("Same as usual");
  fireEvent.press(button);
  fireEvent.press(button);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await waitFor(() => expect(careRingCalls().length).toBe(1));
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test("Vomit: two quick taps on the one-off log save ONE log", async () => {
  global.fetch = pendingFetch();
  const { getByText } = render(<VomitTrackerModal visible onClose={jest.fn()} />);
  const button = getByText("Vomited once");
  fireEvent.press(button);
  fireEvent.press(button);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await waitFor(() => expect(careRingCalls().length).toBe(1));
});

test("Poo: camera refused for good (Spanish) offers Abrir ajustes, which opens the app settings", async () => {
  mockLangRef.current = "es";
  const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue();
  const { getByText } = render(<PooTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(getByText("Algo cambió"));
  await act(async () => {
    fireEvent.press(getByText("Sacar foto"));
  });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  const [title, body, buttons] = Alert.alert.mock.calls[0];
  expect(title).toBe("Se necesita permiso de cámara");
  expect(body).toBe("Se necesita permiso de cámara para sacar fotos.");
  const settings = buttons.find((b) => b.text === "Abrir ajustes");
  expect(settings).toBeTruthy();
  settings.onPress();
  expect(openSettings).toHaveBeenCalled();
});

test("Feeding countdown card: 'Log as usual' saves once and refreshes the Care Ring before completing", async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ log: { id: 1 } }) }));
  const onComplete = jest.fn();
  const reminder = { id: "r1", title: "Dinner", type: "feeding", scheduledAt: new Date(Date.now() + 3600e3).toISOString() };
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const { getByText } = render(
    <QueryClientProvider client={client}>
      <FeedingCountdownCard reminder={reminder} onComplete={onComplete} onSnooze={jest.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.press(getByText("Log as usual"));
  await waitFor(() => expect(onComplete).toHaveBeenCalledWith(reminder));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(careRingCalls().length).toBe(1);
});

// R3-4: the option chips rendered the raw stored value ("small", "low", "high"), capitalised by CSS, so
// Spanish users read English. The stored value is unchanged; only the label is translated.
test("Poo amount chips are in the app language (Spanish), stored value unchanged", () => {
  mockLangRef.current = "es";
  const { getByText, queryByText } = render(<PooTrackerModal visible onClose={jest.fn()} />);
  fireEvent.press(getByText("Algo cambió"));
  for (const label of ["Poca", "Media", "Mucha"]) expect(getByText(label)).toBeTruthy();
  expect(queryByText("small")).toBeNull();
});

test("Food appetite and water level chips are in the app language (Spanish)", () => {
  mockLangRef.current = "es";
  const food = render(<FoodWaterTrackerModal visible onClose={jest.fn()} initialType="food" />);
  fireEvent.press(food.getByText("Comida y premios"));
  fireEvent.press(food.getByText("Algo cambió"));
  for (const label of ["Bajo", "Normal", "Alto"]) expect(food.getByText(label)).toBeTruthy();
  expect(food.queryByText("low")).toBeNull();
  food.unmount();
  const water = render(<FoodWaterTrackerModal visible onClose={jest.fn()} initialType="water" />);
  fireEvent.press(water.getByText("Ingesta de agua"));
  for (const label of ["Bajo", "Normal", "Alto"]) expect(water.getByText(label)).toBeTruthy();
  expect(water.queryByText("high")).toBeNull();
});
