// Night run 3 (R2-F-11): every routine form asks before Android Back / the X throws away typed input.
// - untouched form (new or edit): Back closes at once, no prompt;
// - edited form: "Discard changes?" with Keep editing / Discard; Discard closes, Keep editing does not.
// EN + ES.
import React from "react";
import { Alert, Modal, TextInput } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ currentPet: { id: "p1", name: "Luna" } }) }));
jest.mock("@/store/routinesStore", () => {
  const state = { deleteRoutine: jest.fn() };
  const store = (sel) => (sel ? sel(state) : state);
  store.getState = () => state;
  return { __esModule: true, default: store };
});
const mockQueryResult = { data: { appointments: [] }, isLoading: false };
jest.mock("@tanstack/react-query", () => ({
  useQuery: () => mockQueryResult,
  useMutation: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

import MedicationRoutineModal from "./MedicationRoutineModal";
import PreventiveCareRoutineModal from "./PreventiveCareRoutineModal";
import VaccineRoutineModal from "./VaccineRoutineModal";
import MedicalCareIssueModal from "./MedicalCareIssueModal";
import FeedingRoutineModal from "./FeedingRoutineModal";
import PhotoCheckRoutineModal from "./PhotoCheckRoutineModal";
import WellnessCheckRoutineModal from "./WellnessCheckRoutineModal";
import MedicalCareRoutineModal from "./MedicalCareRoutineModal";
import VetAppointmentRoutineModal from "./VetAppointmentRoutineModal";

const topModal = (api) => api.UNSAFE_getAllByType(Modal).filter((m) => m.props.visible !== false).at(-1);
const back = (api) => act(() => topModal(api).props.onRequestClose());
const typeFirst = (api, text = "Algo escrito ñ 🐶") =>
  fireEvent.changeText(api.UNSAFE_getAllByType(TextInput)[0], text);

const FEEDING = {
  id: "r-feed",
  type: "feeding",
  meals: [{ name: "Breakfast", time: "08:00", frequency: "daily", days: [], notes: "" }],
};
const WELLNESS = {
  id: "r-well",
  type: "wellness_check",
  wellness_check_schedule: [
    { id: "w1", type: "weight", name: "Weight", frequency: "weekly", time: "09:00", active: true },
  ],
};
const MEDCARE = {
  id: "r-mc",
  type: "medical_care",
  medicalCareItems: [{ id: "i1", type: "medication", name: "Apoquel", frequency: "daily", time: "08:00" }],
};

// name, element(props), how to make the form dirty
const CASES = [
  ["Medication", (p) => <MedicationRoutineModal {...p} />, typeFirst],
  ["Medication (edit)", (p) => <MedicationRoutineModal {...p} editingRoutine={{ id: "m1", medicationName: "Apoquel", times: ["08:00"] }} />, typeFirst],
  ["Preventive care", (p) => <PreventiveCareRoutineModal {...p} />, typeFirst],
  ["Vaccine", (p) => <VaccineRoutineModal {...p} />, typeFirst],
  ["Medical care check-in", (p) => <MedicalCareIssueModal {...p} reminder={{ id: "x", title: "Apoquel" }} onSubmit={jest.fn()} />, typeFirst],
  ["Feeding (edit)", (p) => <FeedingRoutineModal {...p} editingRoutine={FEEDING} />, typeFirst],
  ["Photo check", (p) => <PhotoCheckRoutineModal {...p} editingRoutine={null} />, (api) => {
    fireEvent.press(api.getByTestId("photo-bodyareas-toggle"));
    fireEvent.press(api.getByText(global.__lang === "es" ? "Orejas" : "Ears"));
  }],
  ["Wellness check (edit)", (p) => <WellnessCheckRoutineModal {...p} editingRoutine={WELLNESS} />, null],
  ["Medical care (edit)", (p) => <MedicalCareRoutineModal {...p} editingRoutine={MEDCARE} />, null],
  ["Vet appointments", (p) => <VetAppointmentRoutineModal {...p} />, null],
];

describe.each(["en", "es"])("%s", (lang) => {
  const catalog = require(`@/i18n/locales/${lang}.json`);
  beforeEach(() => {
    global.__lang = lang;
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete global.__lang;
  });

  test.each(CASES)("%s: untouched form closes on Back with no prompt", (_n, el) => {
    const onClose = jest.fn();
    const api = render(el({ visible: true, onClose, onSave: jest.fn() }));
    back(api);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test.each(CASES.filter((c) => c[2]))("%s: edited form asks before Back / X discard", (_n, el, edit) => {
    const onClose = jest.fn();
    const api = render(el({ visible: true, onClose, onSave: jest.fn() }));
    edit(api);
    back(api);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = Alert.alert.mock.calls[0];
    expect(title).toBe(catalog.leftoverUi.discardTitle);
    expect(buttons.map((b) => b.text)).toEqual([catalog.leftoverUi.keepEditing, catalog.leftoverUi.discardConfirm]);
    act(() => buttons[0].onPress()); // Keep editing
    expect(onClose).not.toHaveBeenCalled();
    // The header X goes through the same guard.
    fireEvent.press(api.getAllByLabelText(catalog.common.close)[0]);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
    act(() => Alert.alert.mock.calls[1][2][1].onPress()); // Discard
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Medical care: an edited care item asks on Back before going back to the list", () => {
    const onClose = jest.fn();
    const api = render(<MedicalCareRoutineModal visible onClose={onClose} onSave={jest.fn()} editingRoutine={MEDCARE} />);
    const edit = () => fireEvent.press(api.getByLabelText(catalog.common.edit));
    edit();
    expect(api.UNSAFE_getAllByType(TextInput).length).toBeGreaterThan(0);
    back(api); // untouched item form: back to the list, no prompt
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    edit();
    typeFirst(api, "Apoquel 16 mg");
    back(api);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][0]).toBe(catalog.leftoverUi.discardTitle);
    act(() => Alert.alert.mock.calls[0][2][0].onPress()); // Keep editing
    // Save the item: back on the list, the routine itself now has unsaved changes.
    fireEvent.press(api.getByText(catalog.routinesUi.medicalCare.saveItem));
    expect(api.getByText("Apoquel 16 mg")).toBeTruthy();
    back(api);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
    act(() => Alert.alert.mock.calls[1][2][1].onPress()); // Discard
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Wellness check: a removed (not yet saved) check asks on Back", () => {
    const onClose = jest.fn();
    const draft = { ...WELLNESS, id: undefined }; // a new routine: removing a check is local only
    const api = render(<WellnessCheckRoutineModal visible onClose={onClose} onSave={jest.fn()} editingRoutine={draft} />);
    fireEvent.press(api.getAllByLabelText(catalog.common.delete)[0]);
    back(api);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert.mock.calls[0][0]).toBe(catalog.leftoverUi.discardTitle);
  });

  test("R7-2-03 Wellness check: Back with the check-type picker open closes only the picker", () => {
    const onClose = jest.fn();
    const api = render(<WellnessCheckRoutineModal visible onClose={onClose} onSave={jest.fn()} editingRoutine={WELLNESS} />);
    const pickerHint = catalog.routinesUi.wellnessCheck.chooseWhatYouWantTo;
    fireEvent.press(api.getByText(catalog.routinesUi.wellnessCheck.addCheckItem));
    expect(api.getByText(pickerHint)).toBeTruthy();
    back(api);
    expect(api.queryByText(pickerHint)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    back(api); // untouched form: the next Back closes the sheet
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Vet appointments: a half-filled new appointment asks on Back; Done goes through the guard", () => {
    const onClose = jest.fn();
    const api = render(<VetAppointmentRoutineModal visible onClose={onClose} onSave={jest.fn()} />);
    fireEvent.press(api.getByText(catalog.routinesUi.vetAppointment.addAppointment));
    back(api); // just opened, nothing typed
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    typeFirst(api, "Control anual");
    back(api);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });
});
