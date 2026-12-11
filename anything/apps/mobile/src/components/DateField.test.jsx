import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { Text } from "react-native";
import { Platform } from "react-native";
import DateField, { isWheelRoll } from "./DateField";
import { toCanonicalDate, isValidDate } from "../utils/canonicalDateTime";

// Resolve t() against the real English catalog.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());

jest.mock("@react-native-community/datetimepicker", () => {
  const React = require("react");
  return {
    __esModule: true,
    default: (props) => React.createElement("DateTimePicker", props),
  };
});

jest.mock("lucide-react-native", () => ({
  Calendar: () => null,
  Clock: () => null,
}));

const findPickers = (renderer) =>
  renderer.root.findAll((n) => n.type === "DateTimePicker");

const press = (renderer, testID) => {
  const [node] = renderer.root.findAll(
    (n) => n.props.testID === testID && typeof n.props.onPress === "function",
  );
  act(() => node.props.onPress());
};

const fieldText = (renderer) =>
  renderer.root.findAllByType(Text)[0].props.children;

const render = (props) => {
  let renderer;
  act(() => {
    renderer = TestRenderer.create(<DateField {...props} />);
  });
  return renderer;
};

// Only Date is faked: the iOS calendar's "wheel roll vs day tap" check compares the pick with today, so a pick
// whose day matched today's (e.g. 1 Jan when run on the 1st) would read as a wheel roll and keep it open.
const DATE_ONLY = {
  now: new Date(2026, 5, 15, 12, 0, 0),
  doNotFake: [
    "nextTick", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout",
    "clearTimeout", "queueMicrotask", "hrtime", "performance", "requestAnimationFrame",
    "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback",
  ],
};

describe("DateField", () => {
  beforeEach(() => jest.useFakeTimers(DATE_ONLY));
  afterEach(() => {
    jest.useRealTimers();
    Platform.OS = "ios";
  });

  it("shows the placeholder when empty and no picker until tapped", () => {
    const r = render({ value: "", onChange: jest.fn(), testID: "f" });
    expect(fieldText(r)).toBe("Select date");
    expect(findPickers(r)).toHaveLength(0);
  });

  it('displays canonical values as "21 April 2025"', () => {
    const r = render({ value: "2025-04-21", onChange: jest.fn() });
    expect(fieldText(r)).toBe("21 April 2025");
  });

  it("displays legacy MM/DD/YYYY values the same way", () => {
    const r = render({ value: "04/21/2025", onChange: jest.fn() });
    expect(fieldText(r)).toBe("21 April 2025");
  });

  it("opens the calendar on the current value", () => {
    const r = render({ value: "2025-04-21", onChange: jest.fn(), testID: "f" });
    press(r, "f");
    const [picker] = findPickers(r);
    expect(picker.props.mode).toBe("date");
    expect(toCanonicalDate(picker.props.value)).toBe("2025-04-21");
  });

  it("opens on today when empty", () => {
    const r = render({ value: "", onChange: jest.fn(), testID: "f" });
    press(r, "f");
    const [picker] = findPickers(r);
    expect(toCanonicalDate(picker.props.value)).toBe(
      toCanonicalDate(new Date()),
    );
  });

  it("emits canonical YYYY-MM-DD on selection and closes", () => {
    const onChange = jest.fn();
    const r = render({ value: "", onChange, testID: "f" });
    press(r, "f");
    act(() =>
      findPickers(r)[0].props.onChange(
        { type: "set" },
        new Date(2025, 3, 21, 14, 5),
      ),
    );
    expect(onChange).toHaveBeenCalledWith("2025-04-21");
    expect(findPickers(r)).toHaveLength(0);
  });

  it("does not emit when the picker is dismissed", () => {
    const onChange = jest.fn();
    const r = render({ value: "2025-04-21", onChange, testID: "f" });
    press(r, "f");
    act(() =>
      findPickers(r)[0].props.onChange({ type: "dismissed" }, undefined),
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(findPickers(r)).toHaveLength(0);
  });

  describe("hardening (1969 bug)", () => {
    const BROKEN = [null, undefined, "", 0, NaN, new Date(NaN), "garbage", "1969-12-31", "1970-01-01"];

    it.each(BROKEN.map((v) => [String(v), v]))(
      "value %s shows the placeholder and opens the picker on today with a VALID Date",
      (_l, value) => {
        const r = render({ value, onChange: jest.fn(), testID: "f" });
        expect(fieldText(r)).toBe("Select date");
        press(r, "f");
        const [picker] = findPickers(r);
        expect(isValidDate(picker.props.value)).toBe(true);
        expect(toCanonicalDate(picker.props.value)).toBe(toCanonicalDate(new Date()));
      },
    );

    it("a future date is committed as the same calendar day (no 1969 jump)", () => {
      const onChange = jest.fn();
      const r = render({ value: "", onChange, testID: "f" });
      press(r, "f");
      act(() => findPickers(r)[0].props.onChange({ type: "set" }, new Date(2031, 11, 5, 23, 59)));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("2031-12-05");
    });

    it("30 Nov stays 30 Nov (day-edge times)", () => {
      const onChange = jest.fn();
      const r = render({ value: "", onChange, testID: "f" });
      press(r, "f");
      act(() => findPickers(r)[0].props.onChange({ type: "set" }, new Date(2026, 10, 30, 0, 0, 0)));
      expect(onChange).toHaveBeenLastCalledWith("2026-11-30");
    });

    it.each([
      ["undefined date", { type: "set" }, undefined],
      ["Invalid Date", { type: "set" }, new Date(NaN)],
      ["epoch timestamp 0", { type: "set" }, new Date(0)],
      ["dismissed with a date", { type: "dismissed" }, new Date(2031, 0, 1)],
    ])("ignores %s and keeps the previous value", (_l, event, selected) => {
      const onChange = jest.fn();
      const r = render({ value: "2026-12-01", onChange, testID: "f" });
      press(r, "f");
      act(() => findPickers(r)[0].props.onChange(event, selected));
      expect(onChange).not.toHaveBeenCalled();
      expect(fieldText(r)).toBe("1 December 2026");
    });

    it("survives repeated open / pick / dismiss cycles without throwing", () => {
      const onChange = jest.fn();
      const r = render({ value: "", onChange, testID: "f" });
      for (let i = 0; i < 5; i++) {
        press(r, "f");
        act(() => findPickers(r)[0].props.onChange({ type: "set" }, new Date(2031, 0, 1 + i)));
        press(r, "f");
        act(() => findPickers(r)[0].props.onChange({ type: "dismissed" }, undefined));
      }
      expect(onChange).toHaveBeenCalledTimes(5);
      expect(onChange).toHaveBeenLastCalledWith("2031-01-05");
    });

    it("hands the native picker valid, stable min/max bounds (a bare new Date() max is normalised)", () => {
      const r = render({
        value: "",
        onChange: jest.fn(),
        testID: "f",
        maximumDate: new Date(),
        minimumDate: new Date(NaN),
      });
      press(r, "f");
      const [picker] = findPickers(r);
      expect(isValidDate(picker.props.maximumDate)).toBe(true);
      expect(toCanonicalDate(picker.props.maximumDate)).toBe(toCanonicalDate(new Date()));
      // An invalid minimum never reaches the native picker as "no bound" (that is read as 0 ms = 1970 on
      // iOS): it falls back to the safe default, 1 Jan 2000 (night run 2026-12-02).
      expect(toCanonicalDate(picker.props.minimumDate)).toBe("2000-01-01");
    });
  });

  // Tats, 2026-12-11: the iOS calendar closed as soon as the month wheel landed on a new month.
  describe("iOS month / year wheels keep the calendar open", () => {
    const pick = (r, date) => act(() => findPickers(r)[0].props.onChange({ type: "set" }, date));

    function Controlled({ onChange: spy, initial = "2025-04-21" }) {
      const [value, setValue] = React.useState(initial);
      return (
        <DateField
          testID="f"
          value={value}
          onChange={(v) => {
            spy(v);
            setValue(v);
          }}
        />
      );
    }
    const renderControlled = (spy) => {
      let renderer;
      act(() => {
        renderer = TestRenderer.create(<Controlled onChange={spy} />);
      });
      return renderer;
    };

    it("rolling month, then year, commits each and stays open; a day tap then closes", () => {
      Platform.OS = "ios";
      const onChange = jest.fn();
      const r = renderControlled(onChange);
      press(r, "f");
      pick(r, new Date(2025, 6, 21)); // month wheel: April -> July
      expect(onChange).toHaveBeenLastCalledWith("2025-07-21");
      expect(findPickers(r)).toHaveLength(1);
      pick(r, new Date(2022, 6, 21)); // year wheel: 2025 -> 2022
      expect(onChange).toHaveBeenLastCalledWith("2022-07-21");
      expect(findPickers(r)).toHaveLength(1);
      pick(r, new Date(2022, 6, 3)); // day tap
      expect(onChange).toHaveBeenLastCalledWith("2022-07-03");
      expect(findPickers(r)).toHaveLength(0);
    });

    it("a wheel roll that clamps the day (31 Mar -> 30 Apr) still stays open", () => {
      expect(isWheelRoll(new Date(2025, 2, 31), new Date(2025, 3, 30))).toBe(true);
      expect(isWheelRoll(new Date(2025, 2, 31), new Date(2025, 1, 28))).toBe(true);
      expect(isWheelRoll(new Date(2025, 2, 15), new Date(2025, 2, 16))).toBe(false);
      expect(isWheelRoll(new Date(2025, 2, 15), new Date(2025, 3, 2))).toBe(false);
      expect(isWheelRoll(undefined, new Date(2025, 3, 2))).toBe(false);
    });

    it("Done closes the calendar and keeps the rolled value", () => {
      Platform.OS = "ios";
      const onChange = jest.fn();
      const r = renderControlled(onChange);
      press(r, "f");
      pick(r, new Date(2025, 9, 21));
      press(r, "f-done");
      expect(findPickers(r)).toHaveLength(0);
      expect(fieldText(r)).toBe("21 October 2025");
    });

    it("Android: the calendar dialog closes itself on OK, and has no extra Done button", () => {
      Platform.OS = "android";
      const onChange = jest.fn();
      const r = renderControlled(onChange);
      press(r, "f");
      expect(r.root.findAll((n) => n.props.testID === "f-done")).toHaveLength(0);
      pick(r, new Date(2025, 6, 21));
      expect(onChange).toHaveBeenLastCalledWith("2025-07-21");
      expect(findPickers(r)).toHaveLength(0);
    });
  });
});
