// The change history (0176): each line names who did what to which entry, which fields changed, in EN and ES.
import React from "react";
import { render } from "@testing-library/react-native";
import { RecordChangesModal, changeLine, changedFieldsLine, changedValueLines } from "./RecordChangesModal";

const mockLangRef = { current: "en" };
let mockData;
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/useSheetInsets", () => ({ usePageSheetTopInset: () => 0 }));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: mockData, isLoading: false, isError: false, refetch: jest.fn() }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

const tFor = (lang) => require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation().t;

const base = { id: 1, recordType: "allergy", recordId: 11, recordLabel: "Chicken", changedFields: [], createdAt: "2026-12-01T12:00:00Z" };

beforeEach(() => {
  mockLangRef.current = "en";
  mockData = {
    available: true,
    nextBefore: null,
    changes: [
      { ...base, id: 3, action: "removed", actorKind: "owner", byMe: true },
      { ...base, id: 2, action: "edited", actorKind: "family", actorName: "Eli", changedFields: ["severity", "reaction"] },
      { ...base, id: 1, action: "added", actorKind: "vet", providerName: "Clínica Norte", recordType: "lab_result", recordLabel: "CBC" },
    ],
  };
});

test("lines name the person, the clinic or the link (EN)", () => {
  const t = tFor("en");
  expect(changeLine(t, { ...base, action: "edited", actorKind: "family", actorName: "Eli" })).toBe("Eli edited allergy “Chicken”");
  expect(changeLine(t, { ...base, action: "added", actorKind: "owner", byMe: true })).toBe("You added allergy “Chicken”");
  expect(changeLine(t, { ...base, action: "added", actorKind: "vet", providerName: null })).toBe("A vet clinic added allergy “Chicken”");
  expect(changeLine(t, { ...base, action: "added", actorKind: "shared_link" })).toBe("Someone with a shared link added allergy “Chicken”");
  expect(changeLine(t, { ...base, action: "removed", actorKind: "family", actorGone: true })).toBe("Former member removed allergy “Chicken”");
  expect(changedFieldsLine(t, ["severity", "reaction"])).toBe("Changed: severity, reaction");
  expect(changedFieldsLine(t, ["vet_phone", "vet_email"])).toBe("Changed: usual vet");
});

test("(ES)", () => {
  const t = tFor("es");
  expect(changeLine(t, { ...base, action: "edited", actorKind: "family", actorName: "Eli" })).toBe("Eli editó la alergia “Chicken”");
  expect(changeLine(t, { ...base, action: "removed", actorKind: "owner", byMe: true })).toBe("Quitaste la alergia “Chicken”");
  expect(changedFieldsLine(t, ["severity"])).toBe("Cambió: gravedad");
});

test("the list renders every change, newest first", () => {
  const s = render(<RecordChangesModal visible petId={7} petName="Luna" onClose={() => {}} />);
  expect(s.getByText("Luna's change history")).toBeTruthy();
  expect(s.getByText("You removed allergy “Chicken”")).toBeTruthy();
  expect(s.getByText("Eli edited allergy “Chicken”")).toBeTruthy();
  expect(s.getByText("Changed: severity, reaction")).toBeTruthy();
  expect(s.getByText("Clínica Norte added lab result “CBC”")).toBeTruthy();
});

test("before the database has the history, it says so instead of an error", () => {
  mockData = { available: false, changes: [], nextBefore: null };
  const s = render(<RecordChangesModal visible petId={7} onClose={() => {}} />);
  expect(s.getByText(/isn't available yet/)).toBeTruthy();
});

// 0180: an edit reads from what to what, and can be reverted.
test("an edit shows old → new values (EN + ES); fields without values keep the Changed line", () => {
  const values = { ordered_by: { old: "Dra. Reyes", new: "Dra. Reyes Maria" }, results: { omitted: true } };
  const en = changedValueLines(tFor("en"), ["ordered_by", "results"], values);
  expect(en.lines.map((l) => l.text)).toEqual(["Ordered by: Dra. Reyes → Dra. Reyes Maria"]);
  expect(en.rest).toEqual(["results"]);
  const es = changedValueLines(tFor("es"), ["ordered_by", "reminder_enabled", "notes"], {
    ordered_by: { old: "Dra. Reyes", new: "Dra. Reyes Maria" },
    reminder_enabled: { old: false, new: true },
    notes: { old: null, new: "Vomitó" },
  });
  expect(es.lines.map((l) => l.text)).toEqual([
    "Solicitado por: Dra. Reyes → Dra. Reyes Maria",
    "Recordatorio: no → sí",
    "Notas: vacío → Vomitó",
  ]);
});

test("the list shows the values, a Revert button on revertable edits, search and filters", () => {
  mockData = {
    available: true,
    nextBefore: null,
    changes: [
      {
        ...base, id: 9, action: "edited", actorKind: "owner", byMe: true, recordType: "lab_result", recordLabel: "CBC",
        changedFields: ["ordered_by"], changedValues: { ordered_by: { old: "Dra. Reyes", new: "Dra. Reyes Maria" } },
        revertable: true,
      },
      { ...base, id: 8, action: "added", actorKind: "owner", byMe: true, revertable: false },
    ],
  };
  const s = render(<RecordChangesModal visible petId={7} petName="Mango" onClose={() => {}} />);
  expect(s.getByText("Ordered by: Dra. Reyes → Dra. Reyes Maria")).toBeTruthy();
  expect(s.getByTestId("record-change-revert-9")).toBeTruthy();
  expect(s.queryByTestId("record-change-revert-8")).toBeNull();
  expect(s.getByTestId("record-changes-search")).toBeTruthy();
  expect(s.getByTestId("record-changes-filter-vaccination")).toBeTruthy();
});
