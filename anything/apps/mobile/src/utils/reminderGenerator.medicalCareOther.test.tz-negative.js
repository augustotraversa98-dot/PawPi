// The manual "Other" care form → saved routine → reminders, in America/Argentina/Buenos_Aires, through the real form:
// open Medical Care, add or edit the item, save the item, save the routine, then run the generator on what was saved.
import React from "react";
import { Switch } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import MedicalCareRoutineModal from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { generateRemindersFromRoutine, generateOverdueInstances } from "@/utils/reminderGenerator";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("en"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () => {
  const { Text } = require("react-native");
  // The row's edit button has only an icon, so that one renders something to press.
  const Edit3 = () => <Text>edit-icon</Text>;
  return new Proxy({}, { get: (_, key) => (key === "then" ? undefined : key === "Edit3" ? Edit3 : () => null) });
});
jest.mock("@/components/DateField", () => {
  const { TextInput } = require("react-native");
  return { __esModule: true, default: ({ value, onChange }) => <TextInput testID="date-field" value={value} onChangeText={onChange} /> };
});
jest.mock("@/components/TimeField", () => {
  const { TextInput } = require("react-native");
  return { __esModule: true, default: ({ value, onChange }) => <TextInput testID="time-field" value={value} onChangeText={onChange} /> };
});

// Saturday 2026-11-28 in Buenos Aires. 22:30 there is already the next day in UTC.
const MORNING = new Date(2026, 10, 28, 8, 0, 0);
const EVENING = new Date(2026, 10, 28, 22, 30, 0);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(MORNING);
});

afterEach(() => jest.useRealTimers());

/** Drive the form and return the routine it hands to the store, as the app holds it afterwards. */
function useForm(editingRoutine, steps) {
  const onSave = jest.fn();
  const screen = render(
    <MedicalCareRoutineModal visible editingRoutine={editingRoutine} onSave={onSave} onClose={jest.fn()} />,
  );
  steps(screen);
  fireEvent.press(screen.getByText("Save item"));
  fireEvent.press(screen.getByText(editingRoutine ? "Save Changes" : "Create Routine"));
  screen.unmount();
  const sent = onSave.mock.calls[0][0];
  return {
    createdAt: new Date().toISOString(),
    ...editingRoutine,
    ...sent,
    id: "100",
    petId: "42",
  };
}

const fill = (screen, { repeat, date, time }) => {
  if (repeat) fireEvent.press(screen.getByText(repeat));
  if (date) fireEvent.changeText(screen.getByTestId("date-field"), date);
  if (time) fireEvent.changeText(screen.getByTestId("time-field"), time);
};

const addOther = (choices = {}) =>
  useForm(null, (screen) => {
    fireEvent.press(screen.getByText("Add care item"));
    fireEvent.press(screen.getByText("Other"));
    fireEvent.changeText(screen.getByPlaceholderText("e.g., Ear cleaning"), "Ear cleaning");
    fill(screen, choices);
  });

const editOther = (routine, choices = {}) =>
  useForm(routine, (screen) => {
    fireEvent.press(screen.getByText("edit-icon"));
    fill(screen, choices);
  });

// A routine saved before this change: the literal stored values.
const alreadySaved = (extra) => ({
  id: "100",
  petId: "42",
  type: "medical_care",
  isActive: true,
  notificationEnabled: true,
  createdAt: "2026-09-01T12:00:00.000Z",
  medicalCareItems: [
    {
      id: "item1",
      type: "other",
      name: "Ear cleaning",
      frequency: "daily",
      times: ["09:00"],
      startDate: "2026-09-01",
      nextDue: "",
      reminderEnabled: true,
      ...extra,
    },
  ],
});

const upcoming = (routine, days = 14) => generateRemindersFromRoutine(routine, days);
const missed = (routine) => generateOverdueInstances(routine, { lookbackDays: 30 });
const local = (r) => {
  const d = new Date(r.scheduledAt);
  return [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
};
const sorted = (list) => list.map(local).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const idOn = (routine, day) => `reminder_100_${routine.medicalCareItems[0].id}_${day}`;

it("runs in a timezone west of UTC", () => {
  expect(MORNING.getTimezoneOffset()).toBe(180);
});

describe('a new "Other" item saved in the form', () => {
  it("left on the preselected Daily, today, 09:00: rings every day from today", () => {
    const routine = addOther();
    const reminders = upcoming(routine, 3);

    expect(reminders.map(local)).toEqual([[11, 28, 9, 0], [11, 29, 9, 0], [11, 30, 9, 0]]);
    expect(reminders[0].id).toBe(idOn(routine, "2026-11-28"));
    expect(missed(routine)).toEqual([]);
  });

  it("a late time rings that same evening, not the next day", () => {
    const routine = addOther({ repeat: "One time", time: "22:00" });

    expect(upcoming(routine).map(local)).toEqual([[11, 28, 22, 0]]);
    expect(upcoming(routine)[0].id).toBe(idOn(routine, "2026-11-28"));
  });

  it("saved in the evening: the picked day is the day it rings", () => {
    jest.setSystemTime(EVENING);
    const routine = addOther({ repeat: "One time", date: "2026-11-29", time: "09:00" });

    expect(upcoming(routine).map(local)).toEqual([[11, 29, 9, 0]]);
  });

  it.each([
    ["Weekly", [[12, 1, 9, 0], [12, 8, 9, 0], [12, 15, 9, 0], [12, 22, 9, 0], [12, 29, 9, 0]]],
    ["Monthly", [[12, 1, 9, 0]]],
    ["One time", [[12, 1, 9, 0]]],
    ["Custom", [[12, 1, 9, 0]]],
  ])("%s", (repeat, expected) => {
    expect(upcoming(addOther({ repeat, date: "2026-12-01" }), 33).map(local)).toEqual(expected);
  });

  it("today's time already past: nothing missed, a weekly one rings next week", () => {
    jest.setSystemTime(EVENING);
    const routine = addOther({ repeat: "Weekly" });

    expect(upcoming(routine).map(local)).toEqual([[12, 5, 9, 0], [12, 12, 9, 0]]);
    expect(missed(routine)).toEqual([]);
  });

  it("a missed one stays in the missed list on later days", () => {
    const routine = addOther({ repeat: "One time" });
    jest.setSystemTime(new Date(2026, 11, 2, 12, 0, 0));

    expect(missed(routine).map(local)).toEqual([[11, 28, 9, 0]]);
    expect(missed(routine)[0].id).toBe(idOn(routine, "2026-11-28"));
  });
});

describe('an already saved "Other" item', () => {
  it("weekly rings on its weekday without being touched", () => {
    // 2026-09-01 was a Tuesday.
    const routine = alreadySaved({ frequency: "weekly" });

    expect(upcoming(routine).map(local)).toEqual([[12, 1, 9, 0], [12, 8, 9, 0]]);
    expect(missed(routine)).toEqual([]);
  });

  it("daily is silent until it is saved again, then rings without a pile of missed ones", () => {
    const old = alreadySaved();
    expect(upcoming(old)).toEqual([]);
    expect(missed(old)).toEqual([]);

    const routine = editOther(old);

    expect(upcoming(routine, 2).map(local)).toEqual([[11, 28, 9, 0], [11, 29, 9, 0]]);
    expect(missed(routine)).toEqual([]);
  });

  it("saving it again after today's time adds no missed reminder", () => {
    jest.setSystemTime(EVENING);
    const routine = editOther(alreadySaved());

    expect(upcoming(routine, 2).map(local)).toEqual([[11, 29, 9, 0], [11, 30, 9, 0]]);
    expect(missed(routine)).toEqual([]);
  });
});

describe("saving an item again", () => {
  const savedOnSaturday = () => addOther();
  const wednesday = () => jest.setSystemTime(new Date(2026, 11, 2, 12, 0, 0));
  const allFive = [[11, 28, 9, 0], [11, 29, 9, 0], [11, 30, 9, 0], [12, 1, 9, 0], [12, 2, 9, 0]];

  it("without touching the schedule keeps what was missed", () => {
    const first = savedOnSaturday();
    wednesday();
    const again = editOther(first);

    expect(sorted(missed(again))).toEqual(allFive);
  });

  it("with a new time starts counting from that save", () => {
    const first = savedOnSaturday();
    wednesday();
    const again = editOther(first, { time: "11:00" });

    expect(missed(again)).toEqual([]);
    expect(upcoming(again, 2).map(local)).toEqual([[12, 3, 11, 0], [12, 4, 11, 0]]);
  });

  it("switching its reminder back on starts counting from that save", () => {
    const first = savedOnSaturday();
    const off = { ...first, medicalCareItems: [{ ...first.medicalCareItems[0], reminderEnabled: false }] };
    wednesday();
    const again = useForm(off, (screen) => {
      fireEvent.press(screen.getByText("edit-icon"));
      // The first switch is "Reminder enabled".
      fireEvent(screen.UNSAFE_getAllByType(Switch)[0], "valueChange", true);
    });

    expect(missed(again)).toEqual([]);
  });
});
