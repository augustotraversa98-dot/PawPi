// Correcting a vet-record entry in place, "Edited by" on each entry, the change history (migration 0176), the
// Medications tab listing the pet's medications, and the history open from the start. EN + ES.
import React from "react";
import { StyleSheet } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import HealthVetRecord from "./HealthVetRecord";

const mockLangRef = { current: "en" };
let mockQueryData;
const mockQueryOpts = {};
let mockPet;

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
const mockModalProps = {};
jest.mock("./VetRecord/AddVetNoteModal", () => ({
  AddVetNoteModal: (p) => {
    mockModalProps.note = p;
    return null;
  },
}));
jest.mock("./VetRecord/AddVetRecordModal", () => ({
  AddVetRecordModal: (p) => {
    mockModalProps.record = p;
    return null;
  },
}));
jest.mock("./VetRecord/RecordChangesModal", () => {
  const { Text } = require("react-native");
  return { RecordChangesModal: ({ petId }) => <Text testID="record-changes-modal">{String(petId)}</Text> };
});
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


const owner = { id: 7, name: "Luna", is_shared: false, access_role: "owner" };
const family = { id: 7, name: "Luna", is_shared: true, access_role: "family" };
const mockInvalidate = jest.fn();

beforeEach(() => {
  mockLangRef.current = "en";
  mockPet = owner;
  mockVaccines = [];
  for (const k of Object.keys(mockModalProps)) delete mockModalProps[k];
  mockQueryData = {
    "vet-record-summary": { medicationsCount: 1 },
    "pet-medical-profile": {},
    "vet-record-allergies": {
      allergies: [
        {
          id: 11, allergen: "Chicken", severity: "Mild", created_by_name: "Ana", created_by_role: "owner",
          created_at: "2026-11-01T12:00:00Z", updated_by_user_id: 2, updated_by_name: "Eli",
          updated_at: "2026-12-01T12:00:00Z",
        },
      ],
    },
    "vet-record-conditions": { conditions: [{ id: 12, condition: "Otitis", status: "managed" }] },
    "vet-record-surgeries": { surgeries: [{ id: 13, procedure: "Spay", surgery_date: "2026-01-10" }] },
    "vet-record-lab-results": {
      labResults: [
        { id: 14, test_name: "Blood panel", test_date: "2026-11-01" },
        { id: 15, test_name: "X-ray", test_date: "2026-11-02", added_by_provider_id: 50, added_by_provider_name: "Norte" },
      ],
    },
    "vet-record-documents": { documents: [] },
    "vet-record-notes": {
      notes: [
        { id: 21, note: "Limping", note_date: "2026-11-03", created_by_role: "owner" },
        { id: 22, note: "Recheck in 10 days", note_date: "2026-11-04", vet_name: "Dr. P" },
      ],
    },
    "vet-appointments": { appointments: [] },
    "pet-medications": [
      { id: 31, name: "Amoxicillin", dose: "250 mg", frequency: "Every 12 hours", status: "active", prescribed_by: "Dr. P" },
      { id: 32, name: "Carprofen", status: "completed", end_date: "2026-10-01" },
    ],
  };
});

const tab = (s, key) => fireEvent.press(s.getByTestId(`history-tab-${key}`));

describe("correcting an entry in place", () => {
  test.each([
    ["allergy", "conditions", 11],
    ["condition", "conditions", 12],
    ["surgery", "visits", 13],
    ["lab", "labs", 14],
  ])("%s: the pencil opens the form on that entry", (kind, tabKey, id) => {
    const s = render(<HealthVetRecord />);
    tab(s, tabKey);
    fireEvent.press(s.getByTestId(`edit-${kind}`));
    expect(mockModalProps.record.visible).toBe(true);
    expect(mockModalProps.record.recordType).toBe(kind);
    expect(mockModalProps.record.record.id).toBe(id);
  });

  test("a family member can correct entries too, but not delete them", () => {
    mockPet = family;
    const s = render(<HealthVetRecord />);
    tab(s, "conditions");
    expect(s.getByTestId("edit-allergy")).toBeTruthy();
    expect(s.queryByTestId("delete-allergy")).toBeNull();
  });

  test("an entry a vet added has no pencil (it stays the vet's)", () => {
    const s = render(<HealthVetRecord />);
    tab(s, "labs");
    expect(s.getAllByTestId("edit-lab")).toHaveLength(1); // the owner's Blood panel only, not the clinic's X-ray
  });

  test("the owner's own note can be corrected; a clinic's note cannot", () => {
    const s = render(<HealthVetRecord />);
    tab(s, "notes");
    const pencils = s.getAllByTestId("edit-vet-note");
    expect(pencils).toHaveLength(1);
    fireEvent.press(pencils[0]);
    expect(mockModalProps.note.visible).toBe(true);
    expect(mockModalProps.note.note.id).toBe(21);
  });
});

describe("who edited it", () => {
  test("an edited entry says who edited it and when (EN)", () => {
    const s = render(<HealthVetRecord />);
    tab(s, "conditions");
    expect(s.getByText(/Edited by Eli · /)).toBeTruthy();
  });

  test("(ES)", () => {
    mockLangRef.current = "es";
    const s = render(<HealthVetRecord />);
    tab(s, "conditions");
    expect(s.getByText(/Editado por Eli · /)).toBeTruthy();
  });

  test("Change history opens from the history group", () => {
    const s = render(<HealthVetRecord />);
    expect(s.queryByTestId("record-changes-modal")).toBeNull();
    fireEvent.press(s.getByTestId("open-record-changes"));
    expect(s.getByTestId("record-changes-modal")).toBeTruthy();
  });
});

describe("Medications tab lists the pet's medications (was always empty)", () => {
  test("current and finished medications show, with dose and who prescribed", () => {
    const s = render(<HealthVetRecord />);
    tab(s, "medications");
    expect(s.getByText("Amoxicillin")).toBeTruthy();
    expect(s.getByText("250 mg · Every 12 hours")).toBeTruthy();
    expect(s.getByText(/Current · Prescribed by Dr. P/)).toBeTruthy();
    expect(s.getByText("Carprofen")).toBeTruthy();
    expect(s.queryByText("No current medications")).toBeNull();
  });

  test("the Medical history group is open from the start", () => {
    const s = render(<HealthVetRecord />);
    expect(s.getByTestId("history-tab-vaccines")).toBeTruthy();
  });
});
