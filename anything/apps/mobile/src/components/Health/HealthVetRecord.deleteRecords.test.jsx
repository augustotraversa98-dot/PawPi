// Allergies, conditions, surgeries and lab results can be removed by the owner (QA 2026-12-04, F-16):
// before, a wrong entry (a typo, or a Smart Entry proposal saved by mistake) stayed forever. The routes
// already accept DELETE ?id= (owner-only). Family sees no delete control. Severity/status read in the
// reader's language (F-15). EN + ES.
import React from "react";
import { StyleSheet } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import HealthVetRecord from "./HealthVetRecord";

const mockLangRef = { current: "en" };
let mockQueryData;
const mockQueryOpts = {};
let mockPet;

jest.mock("@/hooks/useClinicInvite", () => ({ useClinicRecordSync: () => {} }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@tanstack/react-query", () => ({
  useQuery: (opts) => {
    const key = Array.isArray(opts?.queryKey) ? opts.queryKey[0] : opts?.queryKey;
    mockQueryOpts[key] = opts;
    return { data: mockQueryData[key], isLoading: false, refetch: jest.fn() };
  },
  useMutation: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: mockPet }) }));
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
jest.mock("./VetShare/ShareWithVetSheet", () => {
  const { Text } = require("react-native");
  return { __esModule: true, default: ({ pet }) => <Text testID="vet-share-sheet">{pet.name}</Text> };
});
let mockVaccines;
jest.mock("@/hooks/usePetVaccinations", () => ({
  usePetVaccinations: () => ({ data: mockVaccines, isLoading: false, error: null }),
}));

const { Alert } = require("react-native");
const mockInvalidate = jest.fn();

const owner = { id: 7, name: "Luna", is_shared: false, access_role: "owner" };
const family = { id: 7, name: "Luna", is_shared: true, access_role: "family" };

beforeEach(() => {
  mockLangRef.current = "en";
  mockPet = owner;
  mockVaccines = [];
  mockInvalidate.mockClear();
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true }) }));
  mockQueryData = {
    "vet-record-summary": {},
    "pet-medical-profile": {},
    "vet-record-allergies": { allergies: [{ id: 11, allergen: "QA test", severity: "Mild" }] },
    "vet-record-conditions": { conditions: [{ id: 12, condition: "Otitis", status: "managed" }] },
    "vet-record-surgeries": { surgeries: [{ id: 13, procedure: "Spay", surgery_date: "2026-01-10" }] },
    "vet-record-lab-results": { labResults: [{ id: 14, test_name: "Blood panel", test_date: "2026-11-01" }] },
    "vet-record-documents": { documents: [] },
    "vet-record-notes": { notes: [] },
    "vet-appointments": { appointments: [] },
  };
});

const openTab = (s, key) => {
  void s /* the Medical history group is open from the start */;
  fireEvent.press(s.getByTestId(`history-tab-${key}`));
};

const confirmDelete = () => {
  const buttons = Alert.alert.mock.calls.at(-1)[2];
  return buttons.find((b) => b.style === "destructive").onPress();
};

describe("owner deletes a wrong vet-record entry", () => {
  beforeEach(() => jest.spyOn(Alert, "alert").mockImplementation(() => {}));
  afterEach(() => Alert.alert.mockRestore());

  test.each([
    ["allergy", "conditions", "allergies", 11, "QA test", "vet-record-allergies"],
    ["condition", "conditions", "conditions", 12, "Otitis", "vet-record-conditions"],
    ["surgery", "visits", "surgeries", 13, "Spay", "vet-record-surgeries"],
    ["lab", "labs", "lab-results", 14, "Blood panel", "vet-record-lab-results"],
  ])("%s: asks first, then DELETEs by id and refreshes the list", async (kind, tab, path, id, name, queryKey) => {
    const s = render(<HealthVetRecord />);
    openTab(s, tab);
    fireEvent.press(s.getByTestId(`delete-${kind}`));
    expect(Alert.alert).toHaveBeenCalledWith("Delete record?", expect.stringContaining(`"${name}"`), expect.any(Array));
    expect(global.fetch).not.toHaveBeenCalled(); // nothing is removed before the confirmation
    await confirmDelete();
    expect(global.fetch).toHaveBeenCalledWith(`/api/vet-record/${path}?id=${id}`, { method: "DELETE" });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: [queryKey, 7] });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["vet-record-summary", 7] });
  });

  test("the confirmation is in Spanish for a Spanish reader", () => {
    mockLangRef.current = "es";
    const s = render(<HealthVetRecord />);
    openTab(s, "conditions");
    fireEvent.press(s.getByTestId("delete-allergy"));
    expect(Alert.alert).toHaveBeenCalledWith(
      "¿Eliminar registro?",
      "¿Quitar \"QA test\" de la historia clínica? No se puede deshacer.",
      expect.any(Array),
    );
  });

  test("a failed delete says so and keeps the entry", async () => {
    global.fetch = jest.fn(() => Promise.resolve({ ok: false }));
    const s = render(<HealthVetRecord />);
    openTab(s, "conditions");
    fireEvent.press(s.getByTestId("delete-condition"));
    await confirmDelete();
    expect(Alert.alert).toHaveBeenLastCalledWith(expect.any(String), "Could not delete the record.");
    expect(mockInvalidate).not.toHaveBeenCalled();
  });
});

test("family has no delete control on these entries", () => {
  mockPet = family;
  const s = render(<HealthVetRecord />);
  openTab(s, "conditions");
  expect(s.queryByTestId("delete-allergy")).toBeNull();
  expect(s.queryByTestId("delete-condition")).toBeNull();
  fireEvent.press(s.getByTestId("history-tab-labs"));
  expect(s.queryByTestId("delete-lab")).toBeNull();
});

test("severity and status chips read in Spanish (F-15)", () => {
  mockLangRef.current = "es";
  const s = render(<HealthVetRecord />);
  openTab(s, "conditions");
  expect(s.getByText("Severidad Leve")).toBeTruthy();
  expect(s.getByText("Controlada")).toBeTruthy();
  expect(s.queryByText(/Mild/)).toBeNull();
});

// R5-2: the notifications bell lists recent vet-authored notes from its own ["recent-vet-notes", petId] read —
// deleting a note here must refresh it, or the deleted note stays in the bell.
test("deleting a vet note also refreshes the bell's recent vet notes", async () => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockQueryData["vet-record-notes"] = { notes: [{ id: 21, note: "Revisión", note_date: "2026-11-30", vet_name: "Dra. Pérez" }] };
  const s = render(<HealthVetRecord />);
  openTab(s, "notes");
  fireEvent.press(s.getByTestId("delete-vet-note"));
  await confirmDelete();
  expect(global.fetch).toHaveBeenCalledWith("/api/vet-record/notes?id=21", { method: "DELETE" });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["vet-record-notes", 7] });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["recent-vet-notes", 7] });
  Alert.alert.mockRestore();
});

// R5-2: the summary counts include rows written outside this screen (photo checks, medical-care logs, appointments,
// vaccines from Track): every opening of the Vet record re-reads them.
test("the summary counts are re-read on every opening", () => {
  render(<HealthVetRecord />);
  expect(mockQueryOpts["vet-record-summary"].refetchOnMount).toBe("always");
});
