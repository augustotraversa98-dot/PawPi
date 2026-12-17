// Vet Record → other history tabs (night run 2, R2-E / round-1 D-07): while a tab's list loads it
// shows a spinner, and a FAILED load shows an error + Retry — neither reads as "nothing recorded".
// Covers Conditions & allergies, Visits & procedures, Labs and Notes. EN + ES.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import HealthVetRecord from "./HealthVetRecord";

const mockLangRef = { current: "en" };
let mockQueryData;
let mockQueryState;
const mockRefetch = jest.fn();

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@tanstack/react-query", () => ({
  useQuery: (opts) => {
    const key = Array.isArray(opts?.queryKey) ? opts.queryKey[0] : opts?.queryKey;
    return { data: mockQueryData[key], isLoading: false, isError: false, refetch: mockRefetch, ...(mockQueryState[key] || {}) };
  },
  useMutation: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Luna", is_shared: false, access_role: "owner" } }) }));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("./PhotoCheck/PhotoHistory", () => ({ __esModule: true, default: () => null }));
jest.mock("./VetSummary/VetSummaryDashboard", () => ({ __esModule: true, default: () => null }));
jest.mock("./VetRecord/EditMedicalProfileModal", () => ({ __esModule: true, default: () => null }));
jest.mock("./VetRecord/PrescriptionsSection", () => ({ PrescriptionsSection: () => null }));
jest.mock("./VetRecord/AddVetNoteModal", () => ({ AddVetNoteModal: () => null }));
jest.mock("./VetRecord/AddVetRecordModal", () => ({ AddVetRecordModal: () => null }));
jest.mock("./Medication/MedicationModal", () => ({ __esModule: true, default: () => null }));
jest.mock("./VetRecord/AddDocumentModal", () => ({ AddDocumentModal: () => null }));
// The record-inbox trio reaches the auth store (and through it utils/queryClient, which needs the
// real QueryClient these suites mock away); this screen's tests are not about them.
jest.mock("./VetRecord/AddSeveralDocuments", () => ({ AddSeveralDocuments: () => null }));
jest.mock("./VetRecord/RecordInboxCard", () => ({ RecordInboxCard: () => null }));
jest.mock("./VetRecord/ForwardingAddressCard", () => ({ ForwardingAddressCard: () => null }));
jest.mock("./VetShare/ShareWithVetSheet", () => ({ __esModule: true, default: () => null }));
jest.mock("@/hooks/usePetVaccinations", () => ({
  usePetVaccinations: () => ({ data: [], isLoading: false, error: null, refetch: mockRefetch, ...mockVaccState }),
}));
let mockVaccState = {};

beforeEach(() => {
  mockLangRef.current = "en";
  mockRefetch.mockClear();
  mockQueryState = {};
  mockVaccState = {};
  mockQueryData = {
    "vet-record-summary": {},
    "pet-medical-profile": {},
    "vet-record-allergies": { allergies: [] },
    "vet-record-conditions": { conditions: [] },
    "vet-record-surgeries": { surgeries: [] },
    "vet-record-lab-results": { labResults: [] },
    "vet-record-notes": { notes: [] },
    "vet-appointments": { appointments: [] },
  };
});

const openTab = (s, tab) => {
  void s /* the Medical history group is open from the start */;
  fireEvent.press(s.getByTestId(`history-tab-${tab}`));
};

// [tab, query keys backing it, empty-state title (EN)]
const TABS = [
  ["conditions", ["vet-record-allergies", "vet-record-conditions"], "No conditions or allergies added"],
  ["visits", ["vet-appointments", "vet-record-surgeries"], "No visits or procedures yet"],
  ["labs", ["vet-record-lab-results"], "No lab results yet"],
  ["notes", ["vet-record-notes"], "No history yet"],
];

describe.each(TABS)("%s tab", (tab, keys, emptyTitle) => {
  test("shows the empty state once loaded with no rows", () => {
    const s = render(<HealthVetRecord />);
    openTab(s, tab);
    expect(s.getByText(emptyTitle)).toBeTruthy();
    expect(s.queryByTestId(`${tab}-loading`)).toBeNull();
  });

  test.each(keys)("loading %s shows a spinner, not the empty state", (key) => {
    mockQueryData[key] = undefined;
    mockQueryState[key] = { isLoading: true };
    const s = render(<HealthVetRecord />);
    openTab(s, tab);
    expect(s.getByTestId(`${tab}-loading`)).toBeTruthy();
    expect(s.queryByText(emptyTitle)).toBeNull();
  });

  test.each([
    ["en", "Couldn't load this section. Check your connection and try again."],
    ["es", "No se pudo cargar esta sección. Revisá tu conexión e intentá de nuevo."],
  ])("a failed load (%s) shows an error with Retry", (lang, msg) => {
    mockLangRef.current = lang;
    mockQueryData[keys[0]] = undefined;
    mockQueryState[keys[0]] = { isError: true };
    const s = render(<HealthVetRecord />);
    openTab(s, tab);
    expect(s.getByText(msg)).toBeTruthy();
    expect(s.queryByText(emptyTitle)).toBeNull();
    fireEvent.press(s.getByTestId(`${tab}-error-retry`));
    expect(mockRefetch).toHaveBeenCalled();
  });
});

// R2-E-14 (night 7): the Vaccines tab's failed load said only "Pull to refresh"; it now has the same
// error + Retry as the other tabs. EN + ES.
test.each([
  ["en", "Couldn't load this section. Check your connection and try again."],
  ["es", "No se pudo cargar esta sección. Revisá tu conexión e intentá de nuevo."],
])("vaccines: a failed load (%s) shows an error with Retry", (lang, msg) => {
  mockLangRef.current = lang;
  mockVaccState = { error: new Error("Network request failed") };
  const s = render(<HealthVetRecord />);
  openTab(s, "vaccines");
  expect(s.getByText(msg)).toBeTruthy();
  fireEvent.press(s.getByTestId("vaccines-error-retry"));
  expect(mockRefetch).toHaveBeenCalled();
});
