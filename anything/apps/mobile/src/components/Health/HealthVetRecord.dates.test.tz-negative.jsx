// Vet Record dates in a UTC-negative zone (America/Argentina/Buenos_Aires, UTC-3) — night run 2, R2-E.
// A date-only value ("2026-03-01") and the same DATE serialised as UTC midnight
// ("2026-03-01T00:00:00.000Z") must both read 1 March, never 28 February (new Date('2026-03-01')
// is UTC midnight = Feb 28 21:00 in Buenos Aires). Leap day included. EN + ES.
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
  usePetVaccinations: () => ({ data: [], isLoading: false, error: null }),
}));

beforeEach(() => {
  mockLangRef.current = "en";
  mockQueryState = {};
  mockQueryData = {
    "vet-record-summary": {},
    "pet-medical-profile": {},
    "vet-record-allergies": { allergies: [] },
    "vet-record-conditions": { conditions: [] },
    "vet-record-surgeries": {
      surgeries: [{ id: 1, procedure_name: "Spay", surgery_date: "2028-02-29T00:00:00.000Z" }],
    },
    "vet-record-lab-results": {
      labResults: [
        { id: 1, test_name: "CBC", test_date: "2026-03-01" },
        { id: 2, test_name: "Urinalysis", test_date: "2026-03-01T00:00:00.000Z" },
      ],
    },
    "vet-record-notes": { notes: [] },
    "vet-appointments": { appointments: [] },
  };
});

const openTab = (s, tab) => {
  void s /* the Medical history group is open from the start */;
  fireEvent.press(s.getByTestId(`history-tab-${tab}`));
};

test("runs in the pinned zone", () => {
  expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(180);
});

test.each([
  ["en", "1 March 2026", /28 February 2026/],
  ["es", "1 de marzo de 2026", /28 de febrero/],
])("(%s) lab dates stay on their calendar day", (lang, day, wrong) => {
  mockLangRef.current = lang;
  // formatDisplayDate reads the app language from i18next itself.
  require("i18next").language = lang;
  const s = render(<HealthVetRecord />);
  openTab(s, "labs");
  expect(s.getAllByText(day)).toHaveLength(2);
  expect(s.queryByText(wrong)).toBeNull();
});

test("a leap-day surgery reads 29 February", () => {
  require("i18next").language = "en";
  const s = render(<HealthVetRecord />);
  openTab(s, "visits");
  expect(s.getByText("29 February 2028")).toBeTruthy();
});

afterAll(() => {
  require("i18next").language = "en";
});
