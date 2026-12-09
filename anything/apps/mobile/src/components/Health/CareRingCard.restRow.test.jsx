// The day card's rest row offers only "Pause for a while" (TestFlight 1.0.7 dropped the separate "Taking a rest day?"
// link). A rest day already on still shows "Not a rest day · Pause for a while", and that row must wrap inside the
// card, never run off it (reported on "El día de Mango" in ES). Checked on iOS and Android, EN and ES.
import React from "react";
import { render } from "@testing-library/react-native";
import { Platform, StyleSheet } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/Health/CareRing", () => ({ CareRing: () => null }));
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/ui/Card", () => {
  const { View } = require("react-native");
  return { Card: ({ children }) => <View>{children}</View> };
});
jest.mock("@/utils/engagementNotifications", () => ({ maybeScheduleStreakSave: () => Promise.resolve() }));
jest.mock("@/components/Health/GeneralCheck/GeneralCheckModal", () => () => null);
jest.mock("@/components/Health/WalkActivity/WalkActivityModal", () => () => null);
jest.mock("@/hooks/useFetchHealthData", () => ({ useGeneralChecks: () => ({ data: { checks: [] } }) }));
jest.mock("@/hooks/useHealthReinforcement", () => ({
  useDeleteGeneralCheck: () => ({ mutateAsync: jest.fn() }),
}));
let mockRestDay = false;
jest.mock("@/hooks/useCareRing", () => ({
  useCareRing: () => ({
    data: { walk_done: false, moment_done: false, care_done: false, ring_closed: false, rest_day: mockRestDay, paused: false },
  }),
  useSetRestDay: () => ({ mutate: jest.fn() }),
  useSetPause: () => ({ mutate: jest.fn() }),
  useRepairStreak: () => ({ mutate: jest.fn() }),
  careRingKey: (id) => ["care-ring", id],
}));

let mockLocale = "es";
jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, vars) => {
      const dict =
        mockLocale === "es" ? require("@/i18n/locales/es.json") : require("@/i18n/locales/en.json");
      const val = key.split(".").reduce((o, p) => (o == null ? o : o[p]), dict);
      if (typeof val !== "string") return key;
      return vars ? val.replace(/\{\{(\w+)\}\}/g, (_, n) => String(vars[n] ?? "")) : val;
    },
  }),
}));

import { CareRingCard } from "./CareRingCard";

const flat = (node) => StyleSheet.flatten(node.props.style) || {};
const pressableOf = (textNode) => {
  let n = textNode.parent;
  while (n && n.props.accessibilityRole == null) n = n.parent;
  return n;
};

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
  mockRestDay = false;
});

describe.each(["es", "en"])("pause only (%s)", (locale) => {
  test("no rest-day link, just Pause for a while", () => {
    mockLocale = locale;
    const dict = require(`@/i18n/locales/${locale}.json`).health.careRing;
    const screen = render(<CareRingCard petId={7} petName="Mango" />);
    expect(screen.getByText(dict.pause)).toBeTruthy();
    expect(screen.queryByText(dict.endRest)).toBeNull();
    expect(screen.queryByText("·")).toBeNull();
    expect(screen.queryByText("¿Te tomás un día de descanso?")).toBeNull();
    expect(screen.queryByText("Taking a rest day?")).toBeNull();
  });
});

describe.each(["ios", "android"])("rest row on %s", (os) => {
  test.each([
    ["es", "No es un día de descanso", "Pausar por un tiempo"],
    ["en", null, null],
  ])("wraps inside the card (%s)", (locale, restText, pauseText) => {
    Platform.OS = os;
    mockLocale = locale;
    mockRestDay = true;
    const dict = require(`@/i18n/locales/${locale}.json`).health.careRing;
    const screen = render(<CareRingCard petId={7} petName="Mango" />);

    const rest = screen.getByText(restText ?? dict.endRest);
    const pause = screen.getByText(pauseText ?? dict.pause);

    // Each link's text may shrink and wrap instead of being pushed past the card edge.
    for (const textNode of [rest, pause]) {
      expect(flat(textNode).flexShrink).toBe(1);
      const press = pressableOf(textNode);
      expect(flat(press).flexShrink).toBe(1);
    }

    // The row itself wraps, so the second link drops to a new line on narrow widths / large text.
    const up = (node, pred) => {
      let n = node.parent;
      while (n && !pred(n)) n = n.parent;
      return n;
    };
    const dot = screen.getByText("·");
    const pauseGroup = up(dot, (n) => typeof n.type === "string" && flat(n).maxWidth === "100%");
    const row = up(pauseGroup, (n) => typeof n.type === "string" && flat(n).flexDirection === "row");
    expect(flat(row).flexWrap).toBe("wrap");
    expect(flat(row).flexDirection).toBe("row");

    // The "·" separator moves with the second link and is hidden from screen readers.
    expect(up(pressableOf(pause), (n) => n === pauseGroup)).toBe(pauseGroup);
    expect(dot.props.importantForAccessibility).toBe("no");
    expect(flat(pauseGroup).flexShrink).toBe(1);
    expect(flat(pauseGroup).maxWidth).toBe("100%");
  });
});
