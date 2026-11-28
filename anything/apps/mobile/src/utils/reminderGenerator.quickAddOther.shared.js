// Shared body: an "Other" reminder made by Quick add (it carries a due date), saved by the real Quick add code, edited
// in the real Medical Care form, then read by the generator. Run under Europe/Rome (main suite),
// America/Argentina/Buenos_Aires (tz-negative) and, by hand, UTC. Assertions use local calendar fields.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import MedicalCareRoutineModal from "@/components/Health/Reminders/MedicalCareRoutineModal";
import { generateRemindersFromRoutine, generateOverdueInstances } from "@/utils/reminderGenerator";
import { buildSave } from "@/utils/smartEntry/save";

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
  const { View } = require("react-native");
  return { __esModule: true, default: ({ value, onChange }) => <View testID="date-field" value={value} onChangeText={onChange} /> };
});
jest.mock("@/components/TimeField", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ value, onChange }) => <View testID="time-field" value={value} onChangeText={onChange} /> };
});

// Every repeat Quick add can give an "Other" reminder, with the name the form and the list show.
const QUICK_ADD_REPEATS = [
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["biweekly", "Every 2 weeks"],
  ["monthly", "Monthly"],
  ["every_3_months", "Every 3 months"],
  ["every_6_months", "Every 6 months"],
  ["yearly", "Yearly"],
];
const MANUAL_CHOICES = ["Daily", "Weekly", "Monthly", "One time", "Custom"];
const DATED_ONLY_CHOICES = ["Every 2 weeks", "Every 3 months", "Every 6 months", "Yearly"];

export function defineQuickAddOtherTests() {
  // Saturday 2026-11-28, 08:00 local.
  const at = (month, day, hour = 8, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute, 0);
  const setNow = (...args) => jest.setSystemTime(at(...args));

  beforeEach(() => {
    jest.useFakeTimers();
    setNow(11, 28);
  });
  afterEach(() => jest.useRealTimers());

  /** The routine Quick add saves for a confirmed "Other" reminder, as the app holds it afterwards. */
  const quickAdd = (next_due, repeat) => {
    const { routine } = buildSave(
      { type: "reminder", fields: { title: "Ear cleaning", care_type: "other", next_due, repeat } },
      { petId: "42", today: "2026-11-28", t: (k) => k, now: new Date() },
    );
    return { ...routine, id: "100", petId: "42", createdAt: new Date().toISOString() };
  };

  const openItem = (routine) => {
    const onSave = jest.fn();
    const screen = render(
      <MedicalCareRoutineModal visible editingRoutine={routine} onSave={onSave} onClose={jest.fn()} />,
    );
    const listRow = () => screen.getByText(/^Other/);
    return {
      screen,
      onSave,
      rowText: () => [].concat(listRow().props.children).join(""),
      open: () => fireEvent.press(screen.getByText("edit-icon")),
    };
  };

  /** Open the item in the form, change what is given, save the item and the routine. */
  const edit = (routine, { repeat, date, time } = {}) => {
    const { screen, onSave, open } = openItem(routine);
    open();
    if (repeat) fireEvent.press(screen.getByText(repeat));
    if (date) fireEvent.changeText(screen.getByTestId("date-field"), date);
    if (time) fireEvent.changeText(screen.getByTestId("time-field"), time);
    fireEvent.press(screen.getByText("Save item"));
    fireEvent.press(screen.getByText("Save Changes"));
    screen.unmount();
    return { ...routine, ...onSave.mock.calls[0][0] };
  };

  const item = (routine) => routine.medicalCareItems[0];
  const upcoming = (routine, days = 14) => generateRemindersFromRoutine(routine, days);
  const missed = (routine) => generateOverdueInstances(routine, { lookbackDays: 30 });
  const local = (r) => {
    const d = new Date(r.scheduledAt);
    return [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
  };
  const idOn = (routine, day) => `reminder_100_${item(routine).id}_${day}`;

  describe("the edit form of a Quick add item", () => {
    it("shows the due date, not the day the item was added", () => {
      const { screen, open } = openItem(quickAdd("2026-12-05", "monthly"));
      open();

      expect(screen.getByTestId("date-field").props.value).toBe("2026-12-05");
      expect(screen.getByTestId("time-field").props.value).toBe("09:00");
    });

    it("Date Dec 2 and Time 18:30: the next reminder rings Dec 2 at 18:30", () => {
      const before = quickAdd("2026-12-05", "monthly");
      const routine = edit(before, { date: "2026-12-02", time: "18:30" });

      expect(upcoming(routine).map(local)).toEqual([[12, 2, 18, 30]]);
      expect(upcoming(routine)[0].id).toBe(idOn(routine, "2026-12-02"));
      expect(item(routine).nextDue).toBe("2026-12-02");
      expect(item(routine).startDate).toBe(item(before).startDate);
    });

    it.each(["00:15", "18:30", "23:45"])("a new time (%s) keeps the reminder's id for that day", (time) => {
      const before = quickAdd("2026-12-05", "monthly");
      const routine = edit(before, { time });
      const [hours, minutes] = time.split(":").map(Number);

      expect(upcoming(routine).map(local)).toEqual([[12, 5, hours, minutes]]);
      expect(upcoming(routine)[0].id).toBe(upcoming(before)[0].id);
      expect(upcoming(routine)[0].id).toBe(idOn(routine, "2026-12-05"));
    });

    it("untouched, it still rings at 09:00 on the due date", () => {
      const routine = edit(quickAdd("2026-12-05", "monthly"));

      expect(upcoming(routine).map(local)).toEqual([[12, 5, 9, 0]]);
    });

    it("is not missed before its chosen time, and is after it", () => {
      const routine = edit(quickAdd("2026-12-05", "monthly"), { time: "18:30" });
      setNow(12, 5, 12);

      expect(missed(routine)).toEqual([]);
      expect(upcoming(routine).map(local)).toEqual([[12, 5, 18, 30]]);

      setNow(12, 5, 19);
      expect(missed(routine).map(local)).toEqual([[12, 5, 18, 30]]);
      expect(missed(routine)[0].id).toBe(idOn(routine, "2026-12-05"));
    });

    it('"One time" rings once, at the chosen time', () => {
      const routine = edit(quickAdd("2026-12-05", "monthly"), { repeat: "One time", time: "18:30" });

      expect(upcoming(routine, 60).map(local)).toEqual([[12, 5, 18, 30]]);
      setNow(12, 7);
      expect(missed(routine).map(local)).toEqual([[12, 5, 18, 30]]);
    });

    it("an item with no repeat saved rings once, at the chosen time", () => {
      const saved = edit(quickAdd("2026-12-05", "monthly"), { time: "18:30" });
      const routine = { ...saved, medicalCareItems: [{ ...item(saved), frequency: "" }] };

      expect(upcoming(routine, 60).map(local)).toEqual([[12, 5, 18, 30]]);
    });
  });

  describe("repeats Quick add can create", () => {
    it.each(QUICK_ADD_REPEATS)("%s: named in the list and preselected in the form", (repeat, label) => {
      const { screen, open, rowText } = openItem(quickAdd("2026-11-29", repeat));

      expect(rowText()).toBe(`Other · ${label}`);
      open();
      expect(screen.getByRole("button", { name: label, selected: true })).toBeTruthy();
      expect(screen.getAllByRole("button", { selected: true })).toHaveLength(1);
    });

    it.each(QUICK_ADD_REPEATS)("%s: saved without touching the repeat, it keeps its interval", (repeat) => {
      const before = quickAdd("2026-11-29", repeat);
      const routine = edit(before);

      expect(item(routine).frequency).toBe(repeat);
      expect(item(routine).repeatInterval).toBe(repeat);
      expect(upcoming(routine, 400).map(local)).toEqual(upcoming(before, 400).map(local));
    });

    it.each(QUICK_ADD_REPEATS)("%s: changing the time keeps its interval", (repeat) => {
      const routine = edit(quickAdd("2026-11-29", repeat), { time: "18:30" });

      expect(item(routine).frequency).toBe(repeat);
      expect(upcoming(routine, 400)[0] && local(upcoming(routine, 400)[0])).toEqual([11, 29, 18, 30]);
    });

    it.each([
      ["daily", [[12, 1], [12, 2]]],
      ["weekly", [[12, 1], [12, 8]]],
      ["biweekly", [[12, 1], [12, 15]]],
      ["monthly", [[12, 1], [1, 1]]],
      ["every_3_months", [[12, 1], [3, 1]]],
      ["every_6_months", [[12, 1], [6, 1]]],
      ["yearly", [[12, 1], [12, 1]]],
    ])("%s: repeats from the due date at the chosen time", (repeat, firstTwo) => {
      const routine = edit(quickAdd("2026-12-01", repeat), { time: "18:30" });

      expect(upcoming(routine, 400).slice(0, 2).map(local)).toEqual(firstTwo.map(([m, d]) => [m, d, 18, 30]));
    });
  });

  describe("extra fix: Custom rings once", () => {
    const custom = () => edit(quickAdd("2026-12-05", "monthly"), { repeat: "Custom" });

    it("only on the due date, never daily and never before it", () => {
      const routine = custom();

      expect(upcoming(routine, 60).map(local)).toEqual([[12, 5, 9, 0]]);
      expect(upcoming(routine, 60)[0].id).toBe(idOn(routine, "2026-12-05"));
    });

    it("missed once afterwards, and nothing more", () => {
      const routine = custom();
      setNow(12, 10);

      expect(missed(routine).map(local)).toEqual([[12, 5, 9, 0]]);
      expect(upcoming(routine, 60)).toEqual([]);
    });

    it("at the chosen time", () => {
      const routine = edit(quickAdd("2026-12-05", "monthly"), { repeat: "Custom", time: "18:30" });

      expect(upcoming(routine, 60).map(local)).toEqual([[12, 5, 18, 30]]);
    });
  });

  describe("extra fix: never before the date the form shows", () => {
    it.each([
      ["daily, saved by Quick add itself for tomorrow", () => quickAdd("2026-11-29", "daily"), "2026-11-29"],
      ["daily, date moved to Dec 2", () => edit(quickAdd("2026-11-29", "daily"), { date: "2026-12-02" }), "2026-12-02"],
      ["weekly, date two repeats away", () => edit(quickAdd("2026-12-05", "weekly"), { date: "2026-12-12" }), "2026-12-12"],
      ["biweekly, date two repeats away", () => edit(quickAdd("2026-12-05", "biweekly"), { date: "2027-01-02" }), "2027-01-02"],
      ["monthly, date two repeats away", () => edit(quickAdd("2026-12-05", "monthly"), { date: "2027-01-05" }), "2027-01-05"],
      ["yearly, date two repeats away", () => edit(quickAdd("2026-12-05", "yearly"), { date: "2028-12-05" }), "2028-12-05"],
    ])("%s", (_, make, expected) => {
      const [year, month, day] = expected.split("-").map(Number);

      expect(new Date(upcoming(make(), 800)[0].scheduledAt)).toEqual(at(month, day, 9, 0, year));
    });

    it("nothing before the date is listed as missed once days have passed", () => {
      // The date set directly on the item, so this does not lean on what the form writes.
      const saved = quickAdd("2026-12-05", "weekly");
      const routine = { ...saved, medicalCareItems: [{ ...item(saved), nextDue: "2026-12-12" }] };
      setNow(12, 6, 12);

      expect(missed(routine)).toEqual([]);

      setNow(12, 20, 12);
      expect(missed(routine).map(local).sort((a, b) => a[1] - b[1])).toEqual([[12, 12, 9, 0], [12, 19, 9, 0]]);
    });

    it("an item saved earlier today for tomorrow shows nothing missed today", () => {
      const routine = quickAdd("2026-11-29", "daily");
      setNow(11, 28, 12);

      expect(missed(routine)).toEqual([]);
    });

    it("a due date already past keeps repeating", () => {
      const routine = quickAdd("2026-11-29", "weekly");
      setNow(12, 10);

      expect(upcoming(routine).map(local)).toEqual([[12, 13, 9, 0], [12, 20, 9, 0]]);
    });
  });

  describe("what must not change", () => {
    const manual = (extra) => ({
      id: "100",
      petId: "42",
      type: "medical_care",
      isActive: true,
      notificationEnabled: true,
      createdAt: new Date().toISOString(),
      medicalCareItems: [
        {
          id: "item1",
          type: "other",
          name: "Ear cleaning",
          frequency: "daily",
          times: ["18:30"],
          startDate: "2026-12-01",
          nextDue: "",
          reminderEnabled: true,
          scheduleSavedAt: new Date().toISOString(),
          ...extra,
        },
      ],
    });

    it("a manual item's form shows its start date and only the five choices", () => {
      const { screen, open } = openItem(manual());
      open();

      expect(screen.getByTestId("date-field").props.value).toBe("2026-12-01");
      MANUAL_CHOICES.forEach((label) => expect(screen.getByRole("button", { name: label })).toBeTruthy());
      DATED_ONLY_CHOICES.forEach((label) => expect(screen.queryByText(label)).toBeNull());
    });

    it("editing a manual item's date still saves the start date and no due date", () => {
      const routine = edit(manual(), { date: "2026-12-03" });

      expect(item(routine).startDate).toBe("2026-12-03");
      expect(item(routine).nextDue).toBe("");
      expect(upcoming(routine, 7).map(local)[0]).toEqual([12, 3, 18, 30]);
    });

    it.each([
      ["daily", "Daily"],
      ["weekly", "Weekly"],
      ["monthly", "Monthly"],
      ["one_time", "One time"],
      ["custom", "Custom"],
    ])("a manual %s item is listed as %s", (frequency, label) => {
      expect(openItem(manual({ frequency })).rowText()).toBe(`Other · ${label}`);
    });

    it.each(["vaccine", "flea_tick", "deworming", "heartworm"])(
      "a dated %s item still rings at 09:00 whatever its saved time",
      (type) => {
        const routine = manual({
          type,
          startDate: "2026-11-28",
          nextDue: "2026-12-05",
          frequency: "monthly",
          repeatInterval: "monthly",
          reminderTiming: "on_due",
        });

        expect(upcoming(routine).map(local)).toEqual([[12, 5, 9, 0]]);
      },
    );
  });
}
