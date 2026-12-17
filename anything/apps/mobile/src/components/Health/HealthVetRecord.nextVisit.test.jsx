// QA night 2026-12-05 (Android, Spanish) N-08: Vet Record → "Next visit" with no appointment showed "No upcoming appointment /
// Schedule a vet visit so PawPi can remind you." and nothing to tap. It now offers "Schedule a vet visit", which opens the same
// form as Routines → Vet visit. Caregivers can't create appointments (server: vet-appointments writes are owner + family), so
// they don't get the button.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import HealthVetRecord from "./HealthVetRecord";

jest.mock("./Reminders/VetAppointmentRoutineModal", () => {
  const { Text } = require("react-native");
  return { __esModule: true, default: ({ visible }) => (visible ? <Text testID="vet-appointment-form">form</Text> : null) };
});

const mockLangRef = { current: "en" };
let mockQueryData;
let mockPet;

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@tanstack/react-query", () => ({
  useQuery: (opts) => {
    const key = Array.isArray(opts?.queryKey) ? opts.queryKey[0] : opts?.queryKey;
    return { data: mockQueryData[key], isLoading: false, refetch: jest.fn() };
  },
  useMutation: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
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

const pet = (access_role) => ({ id: 7, name: "Luna", is_shared: access_role !== "owner", access_role });

beforeEach(() => {
  mockLangRef.current = "en";
  mockPet = pet("owner");
  mockVaccines = [];
  mockQueryData = {
    "vet-record-summary": {},
    "pet-medical-profile": {},
    "vet-record-allergies": { allergies: [] },
    "vet-record-conditions": { conditions: [] },
    "vet-record-surgeries": { surgeries: [] },
    "vet-record-lab-results": { labResults: [] },
    "vet-record-documents": { documents: [] },
    "vet-record-notes": { notes: [] },
    "vet-appointments": { appointments: [] },
  };
});

test.each([
  ["en", "Schedule a vet visit"],
  ["es", "Programar una visita"],
])("(%s) no upcoming appointment: '%s' opens the appointment form", (lang, label) => {
  mockLangRef.current = lang;
  const s = render(<HealthVetRecord />);
  expect(s.queryByTestId("vet-appointment-form")).toBeNull();
  fireEvent.press(s.getByText(label));
  expect(s.getByTestId("vet-appointment-form")).toBeTruthy();
});

test("family (co-owner) gets the button too", () => {
  mockPet = pet("family");
  const s = render(<HealthVetRecord />);
  expect(s.getByTestId("schedule-vet-visit")).toBeTruthy();
});

test("a caregiver, who can't create appointments, gets no button", () => {
  mockPet = pet("caregiver");
  const s = render(<HealthVetRecord />);
  expect(s.queryByTestId("schedule-vet-visit")).toBeNull();
});

test("with an upcoming appointment the card shows it and no schedule button", () => {
  mockQueryData["vet-appointments"] = {
    appointments: [{ id: 1, title: "Annual check-up", appointment_date: "2099-01-10", appointment_time: "10:00", status: "scheduled" }],
  };
  const s = render(<HealthVetRecord />);
  expect(s.getByText("Annual check-up")).toBeTruthy();
  expect(s.queryByTestId("schedule-vet-visit")).toBeNull();
});

test("every upcoming appointment is listed (soonest first), cancelled bookings are not", () => {
  mockQueryData["vet-appointments"] = {
    appointments: [
      { id: 2, title: "Second", appointment_date: "2099-02-10", appointment_time: "10:00", status: "scheduled" },
      { id: 1, title: "First", appointment_date: "2099-01-10", appointment_time: "10:00", status: "scheduled" },
      { id: 3, title: "Gone", appointment_date: "2099-01-05", appointment_time: "10:00", status: "scheduled", provider_id: 9, booking_status: "cancelled" },
    ],
  };
  const s = render(<HealthVetRecord />);
  expect(s.getByTestId("next-visit-1")).toBeTruthy();
  expect(s.getByTestId("next-visit-2")).toBeTruthy();
  expect(s.queryByTestId("next-visit-3")).toBeNull();
});

test("a booking made with a business opens its booking screen", () => {
  mockPush.mockReset();
  mockQueryData["vet-appointments"] = {
    appointments: [
      { id: 112, title: "Chequeos", appointment_date: "2099-01-10", appointment_time: "09:30", status: "scheduled", provider_id: 3, booking_status: "confirmed" },
    ],
  };
  const s = render(<HealthVetRecord />);
  expect(s.getByText("See booking details ›")).toBeTruthy();
  fireEvent.press(s.getByTestId("next-visit-112"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/booking-summary", params: { id: 112 } });
});
