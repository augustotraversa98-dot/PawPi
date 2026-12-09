// Night run 2026-12-02, PR 2 — "Next due" date pickers opened on 1969 (TestFlight build 39).
//
// Root cause: the iOS native picker (datetimepicker 8.x, New Architecture) reads a MISSING
// minimumDate / maximumDate as 0 ms, and its recycled native views keep the previous field's props.
// A DateField with no bounds opened after one with bounds ("Next due" after "Last given") was sent
// maximumDate = 0 = 1 Jan 1970 00:00 UTC = 31 Dec 1969 21:00 in Buenos Aires, so the calendar clamped
// to 1969. Fix: DateField ALWAYS sends real bounds (caller's, else 2000-01-01 .. today + 30 years) and
// TimeField sends the value's whole day on iOS. This file guards that for EVERY calendar:
//   (a) only DateField / TimeField may touch the native picker, and no screen rolls its own date input;
//   (b) every bad input, on iOS and Android, yields a valid, in-bounds, never-1969/1970 picker value and
//       never emits an epoch date;
//   (c) the Vaccine, Flea/tick, Deworming, Heartworm, Supplement, Other and Vet Appointment forms open
//       their date pickers on today with real bounds.

import fs from "fs";
import path from "path";
import React from "react";
import { Platform } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DateField from "./DateField";
import TimeField from "./TimeField";
import { isEpochArtifact, isValidDate, toCanonicalDate } from "../utils/canonicalDateTime";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@react-native-community/datetimepicker", () => {
  const React = require("react");
  return { __esModule: true, default: (props) => React.createElement("DateTimePicker", props) };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : () => null) }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 42, name: "Mango" } }),
}));

const SRC = path.join(__dirname, "..");
const originalOS = Platform.OS;
afterAll(() => {
  Platform.OS = originalOS;
});

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Test-only helpers (src/testing) stub the native picker on purpose; they never ship.
      if (entry.name === "node_modules" || entry.name === "__fixtures__" || entry.name === "testing") continue;
      walk(full, out);
    } else if (/\.(jsx?|tsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}
const SOURCES = walk(SRC).map((file) => ({ file: path.relative(SRC, file), text: fs.readFileSync(file, "utf8") }));

// ── (a) one shared date layer ────────────────────────────────────────────────────────────────────
describe("every calendar goes through the shared DateField / TimeField", () => {
  it("only DateField.jsx and TimeField.jsx import the native date picker", () => {
    const offenders = SOURCES.filter(
      ({ file, text }) =>
        /@react-native-community\/datetimepicker/.test(text) &&
        !["components/DateField.jsx", "components/TimeField.jsx"].includes(file),
    ).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it("no screen builds its own typed date input (YYYY / DD/MM placeholders, date keyboards)", () => {
    const typedDate = /placeholder=\{?\s*["'`][^"'`]*(YYYY|AAAA|DD\/MM|MM\/DD|dd\/mm|mm\/dd)/;
    const offenders = SOURCES.filter(({ text }) => typedDate.test(text)).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it("the shared fields are used across the app (inventory)", () => {
    const users = SOURCES.filter(({ text }) => /<(DateField|TimeField)\b/.test(text)).map((s) => s.file);
    // The forms named in the bug report are in the inventory; a rename that drops one fails here.
    expect(users).toEqual(
      expect.arrayContaining([
        "components/Health/Reminders/MedicalCareRoutineModal.jsx",
        "components/Health/Reminders/VetAppointmentRoutineModal.jsx",
        "app/event-create.jsx",
      ]),
    );
    expect(users.length).toBeGreaterThanOrEqual(20);
  });
});

// ── (b) every bad input, both platforms ─────────────────────────────────────────────────────────
const pickers = (screen) => screen.UNSAFE_queryAllByType("DateTimePicker");

function expectSafePicker(picker) {
  const { value, minimumDate, maximumDate } = picker.props;
  for (const d of [value, minimumDate, maximumDate]) {
    expect(isValidDate(d)).toBe(true);
    expect(isEpochArtifact(d)).toBe(false);
    expect(d.getFullYear()).toBeGreaterThan(1970);
  }
  expect(minimumDate.getTime()).toBeLessThanOrEqual(maximumDate.getTime());
  expect(value.getTime()).toBeGreaterThanOrEqual(minimumDate.getTime());
  expect(value.getTime()).toBeLessThanOrEqual(maximumDate.getTime());
}

const BAD_VALUES = ["", null, undefined, 0, "0", NaN, "Invalid Date", "1969-12-31", "1970-01-01",
  "1970-01-01T00:00:00.000Z", "1969-12-31T21:00:00-03:00", new Date(0), new Date(NaN), "garbage"];
const BAD_BOUNDS = [
  {},
  { minimumDate: undefined, maximumDate: undefined },
  { minimumDate: null, maximumDate: null },
  { minimumDate: new Date(0), maximumDate: new Date(0) },
  { minimumDate: new Date(NaN), maximumDate: "Invalid Date" },
  { minimumDate: 0, maximumDate: "0" },
  { minimumDate: new Date(2030, 0, 1), maximumDate: new Date(2020, 0, 1) }, // min > max
  { minimumDate: new Date(2031, 5, 1) }, // excludes today (future only)
  { maximumDate: new Date(2015, 5, 1) }, // excludes today (past only)
  { minimumDate: new Date(1950, 0, 1) }, // before the hard floor
];

describe.each(["ios", "android"])("DateField on %s", (os) => {
  beforeEach(() => {
    Platform.OS = os;
  });

  it.each(BAD_VALUES.map((v) => [String(v), v]))("value %s opens a valid picker (no bounds given)", (_, value) => {
    const onChange = jest.fn();
    const screen = render(<DateField testID="f" value={value} onChange={onChange} />);
    fireEvent.press(screen.getByTestId("f"));
    const [picker] = pickers(screen);
    expectSafePicker(picker);
    // Empty / bad values open on today.
    expect(toCanonicalDate(picker.props.value)).toBe(toCanonicalDate(new Date()));
  });

  it.each(BAD_BOUNDS.map((b, i) => [i, b]))("bad bounds #%s still give a safe picker for every bad value", (_, bounds) => {
    for (const value of BAD_VALUES) {
      const screen = render(<DateField testID="f" value={value} onChange={jest.fn()} {...bounds} />);
      fireEvent.press(screen.getByTestId("f"));
      expectSafePicker(pickers(screen)[0]);
      screen.unmount();
    }
  });

  it("the picker NEVER receives undefined bounds (the 1969 trigger on iOS)", () => {
    const screen = render(<DateField testID="f" value="" onChange={jest.fn()} />);
    fireEvent.press(screen.getByTestId("f"));
    const [picker] = pickers(screen);
    expect(picker.props.minimumDate).toBeInstanceOf(Date);
    expect(picker.props.maximumDate).toBeInstanceOf(Date);
    expect(toCanonicalDate(picker.props.minimumDate)).toBe("2000-01-01");
    const max = picker.props.maximumDate;
    expect(max.getFullYear()).toBe(new Date().getFullYear() + 30);
  });

  it("caller bounds still win (birthday / last-given style)", () => {
    const today = new Date();
    const screen = render(
      <DateField testID="f" value="" onChange={jest.fn()} minimumDate={new Date(2005, 2, 3)} maximumDate={today} />,
    );
    fireEvent.press(screen.getByTestId("f"));
    const [picker] = pickers(screen);
    expect(toCanonicalDate(picker.props.minimumDate)).toBe("2005-03-03");
    expect(toCanonicalDate(picker.props.maximumDate)).toBe(toCanonicalDate(today));
  });

  it("a stored value before 2000 is still shown (default range widens, never to 1970)", () => {
    const screen = render(<DateField testID="f" value="1998-07-04" onChange={jest.fn()} />);
    fireEvent.press(screen.getByTestId("f"));
    const [picker] = pickers(screen);
    expect(toCanonicalDate(picker.props.value)).toBe("1998-07-04");
    expectSafePicker(picker);
  });

  it("onChange never emits an epoch / invalid / dismissed pick", () => {
    const onChange = jest.fn();
    const screen = render(<DateField testID="f" value="" onChange={onChange} />);
    for (const [event, selected] of [
      [{ type: "set" }, new Date(0)],
      [{ type: "set" }, new Date(NaN)],
      [{ type: "set" }, undefined],
      [{ type: "dismissed" }, new Date()],
      [{ type: "set" }, new Date(1969, 11, 31, 21)],
    ]) {
      fireEvent.press(screen.getByTestId("f"));
      act(() => pickers(screen)[0].props.onChange(event, selected));
    }
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("f"));
    act(() => pickers(screen)[0].props.onChange({ type: "set" }, new Date(2027, 1, 14)));
    expect(onChange).toHaveBeenCalledWith("2027-02-14");
  });
});

describe("TimeField bounds", () => {
  it("iOS: the time wheel always gets the value's whole day as bounds", () => {
    Platform.OS = "ios";
    const screen = render(<TimeField testID="t" value="" onChange={jest.fn()} />);
    fireEvent.press(screen.getByTestId("t"));
    const [picker] = pickers(screen);
    const { value, minimumDate, maximumDate } = picker.props;
    expect(isValidDate(value)).toBe(true);
    expect(toCanonicalDate(minimumDate)).toBe(toCanonicalDate(value));
    expect(toCanonicalDate(maximumDate)).toBe(toCanonicalDate(value));
    expect(minimumDate.getHours()).toBe(0);
    expect(maximumDate.getHours()).toBe(23);
  });

  it("Android: the time dialog gets no date bounds (it ignores them)", () => {
    Platform.OS = "android";
    const screen = render(<TimeField testID="t" value="09:30" onChange={jest.fn()} />);
    fireEvent.press(screen.getByTestId("t"));
    const [picker] = pickers(screen);
    expect(picker.props.minimumDate).toBeUndefined();
    expect(picker.props.maximumDate).toBeUndefined();
    expect(picker.props.value.getHours()).toBe(9);
  });
});

// ── (c) the forms from the bug report ───────────────────────────────────────────────────────────
function openEveryDateField(screen) {
  const fields = screen.UNSAFE_getAllByType(DateField);
  return fields.map((field) => {
    const pressable = field.findAll((n) => typeof n.props.onPress === "function")[0];
    act(() => pressable.props.onPress());
    const picker = field.findAll((n) => n.type === "DateTimePicker")[0];
    const props = picker?.props;
    act(() => pressable.props.onPress()); // close again (only one open at a time)
    return props;
  });
}

const SUBTYPES = [
  ["Vaccine", 2],
  ["Flea / tick prevention", 2],
  ["Deworming", 2],
  ["Heartworm prevention", 2],
  ["Supplement", 1],
  ["Other", 1],
];

describe.each(["ios", "android"])("routine forms open their calendars on today (%s)", (os) => {
  beforeEach(() => {
    Platform.OS = os;
  });

  it.each(SUBTYPES)("Medical Care → %s", (label, minFields) => {
    const MedicalCareRoutineModal = require("./Health/Reminders/MedicalCareRoutineModal").default;
    const screen = render(
      <MedicalCareRoutineModal visible editingRoutine={null} onSave={jest.fn()} onClose={jest.fn()} />,
    );
    fireEvent.press(screen.getAllByText("Add care item")[0]);
    fireEvent.press(screen.getByText(label));
    const opened = openEveryDateField(screen);
    expect(opened.length).toBeGreaterThanOrEqual(minFields);
    for (const props of opened) {
      expectSafePicker({ props });
    }
    // Every EMPTY date field on a new item opens on today.
    const today = toCanonicalDate(new Date());
    expect(opened.map((p) => toCanonicalDate(p.value)).every((d) => d === today)).toBe(true);
  });

  it("Vet Appointment → the date opens on today with real bounds", async () => {
    const VetAppointmentRoutineModal = require("./Health/Reminders/VetAppointmentRoutineModal").default;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ appointments: [] }) });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const screen = render(
      <QueryClientProvider client={qc}>
        <VetAppointmentRoutineModal visible onSave={jest.fn()} onClose={jest.fn()} />
      </QueryClientProvider>,
    );
    fireEvent.press((await screen.findAllByText("Add appointment"))[0]);
    const [dateProps] = openEveryDateField(screen);
    expectSafePicker({ props: dateProps });
    expect(toCanonicalDate(dateProps.value)).toBe(toCanonicalDate(new Date()));
    qc.clear();
  });
});
