// Vet Record → Documents tab (Android QA pass, area D):
//  - while the list loads it shows a spinner, and a FAILED load shows an error + Retry — neither
//    reads as "no documents yet";
//  - tapping a document whose link can't be signed/opened says so instead of doing nothing.
// EN + ES.
import React from "react";
import { Linking } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import HealthVetRecord from "./HealthVetRecord";

const mockLangRef = { current: "en" };
let mockQueryData;
let mockQueryState;
const mockRefetch = jest.fn();
const mockResolve = jest.fn();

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
jest.mock("@/utils/privateMedia", () => ({ resolvePrivateMediaUrl: (...a) => mockResolve(...a) }));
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

const { Alert } = require("react-native");

beforeEach(() => {
  mockLangRef.current = "en";
  mockRefetch.mockClear();
  mockResolve.mockReset();
  mockQueryState = {};
  mockQueryData = {
    "vet-record-summary": {},
    "pet-medical-profile": {},
    "vet-record-documents": {
      documents: [{ id: 3, name: "Rabies certificate", file_url: "vet-docs/7/rabies.pdf", category: "vaccine" }],
    },
    "vet-record-notes": { notes: [] },
    "vet-appointments": { appointments: [] },
  };
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const openDocs = (s) => {
  void s /* the Medical history group is open from the start */;
  fireEvent.press(s.getByTestId("history-tab-documents"));
};

test("loading shows a spinner, not the empty state", () => {
  mockQueryData["vet-record-documents"] = undefined;
  mockQueryState["vet-record-documents"] = { isLoading: true };
  const s = render(<HealthVetRecord />);
  openDocs(s);
  expect(s.getByTestId("documents-loading")).toBeTruthy();
  expect(s.queryByText("No documents yet")).toBeNull();
});

test.each([
  ["en", "Couldn't load the documents."],
  ["es", "No se pudieron cargar los documentos."],
])("a failed load (%s) shows an error with Retry, not 'no documents'", (lang, msg) => {
  mockLangRef.current = lang;
  mockQueryData["vet-record-documents"] = undefined;
  mockQueryState["vet-record-documents"] = { isError: true };
  const s = render(<HealthVetRecord />);
  openDocs(s);
  expect(s.getByText(msg)).toBeTruthy();
  expect(s.queryAllByTestId("vet-document-row")).toHaveLength(0);
  fireEvent.press(s.getByTestId("documents-error-retry"));
  expect(mockRefetch).toHaveBeenCalled();
});

test("a document opens through its signed URL", async () => {
  mockResolve.mockResolvedValue("https://signed/rabies.pdf");
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  const s = render(<HealthVetRecord />);
  openDocs(s);
  fireEvent.press(s.getByTestId("vet-document-row"));
  await waitFor(() => expect(open).toHaveBeenCalledWith("https://signed/rabies.pdf"));
  expect(Alert.alert).not.toHaveBeenCalled();
});

test.each([
  ["en", "signing fails", () => mockResolve.mockRejectedValue(new Error("offline")), "Couldn't open the document. Please try again."],
  ["es", "no app can open it", () => {
    mockResolve.mockResolvedValue("https://signed/rabies.pdf");
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("No Activity found"));
  }, "No se pudo abrir el documento. Probá de nuevo."],
])("(%s) when %s, the tap says so instead of doing nothing", async (lang, _l, arrange, msg) => {
  mockLangRef.current = lang;
  arrange();
  const s = render(<HealthVetRecord />);
  openDocs(s);
  fireEvent.press(s.getByTestId("vet-document-row"));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), msg));
});

// R6-1-03: a stored file_url that is not a web address never reaches the OS (javascript:, intent:, file:).
test.each([["javascript:alert(1)"], ["intent://x#Intent;scheme=evil;end"], ["file:///data/data/x.db"]])(
  "a document whose URL is %s is not opened; the person is told",
  async (bad) => {
    mockLangRef.current = "es";
    mockResolve.mockResolvedValue(bad);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    open.mockClear();
    const s = render(<HealthVetRecord />);
    openDocs(s);
    fireEvent.press(s.getByTestId("vet-document-row"));
    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), "No se pudo abrir el documento. Probá de nuevo."),
    );
    expect(open).not.toHaveBeenCalled();
  },
);
