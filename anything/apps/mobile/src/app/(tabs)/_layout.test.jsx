// Pins the bottom-tab surface after the 2.0 nav promotion AND the iOS 26 Liquid
// Glass migration:
//   - "Services" is a primary bottom tab (Pet Services promoted into main nav);
//   - "Community" is NO LONGER a bottom tab (moved into More);
//   - the primary tabs (Feed / Health / Voice / Services / Profile) are intact and
//     driven by the shared `tabsConfig` array (one source of truth for both bars);
//   - iOS renders the native Liquid Glass bar (expo-router/unstable-native-tabs);
//   - Android keeps the existing floating-pill JS <Tabs>.
// We mock both tab implementations to capture the declared tabs without a full
// navigation runtime, and toggle Platform.OS to exercise each branch.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { Platform, StyleSheet } from "react-native";
import en from "@/i18n/locales/en.json";
import es from "@/i18n/locales/es.json";
import { TABS } from "@/constants/tabsConfig";

// --- Android JS <Tabs> capture ---------------------------------------------
const androidScreens = [];
const mockNavigate = jest.fn();
let capturedScreenOptions = null;
jest.mock("expo-router", () => {
  const Tabs = ({ children, screenOptions }) => {
    capturedScreenOptions = screenOptions;
    return <>{children}</>;
  };
  Tabs.Screen = ({ name, options }) => {
    androidScreens.push({ name, title: options?.title, options });
    return null;
  };
  return { Tabs, useRouter: () => ({ navigate: mockNavigate }) };
});

// --- iOS native tabs capture ------------------------------------------------
const nativeTriggers = [];
const nativeIcons = [];
let capturedNativeProps = null;
jest.mock("expo-router/unstable-native-tabs", () => {
  const NativeTabs = ({ children, ...props }) => {
    capturedNativeProps = props;
    return <>{children}</>;
  };
  NativeTabs.Trigger = ({ name, children }) => {
    nativeTriggers.push(name);
    return <>{children}</>;
  };
  const Icon = (props) => {
    nativeIcons.push(props);
    return null;
  };
  return { NativeTabs, Icon, Label: () => null };
});

jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));
// The Profile tab icon (2.60) reads the current pet; stub the hook so importing
// the layout doesn't pull AsyncStorage/native deps into this structural test.
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: null }),
}));
jest.mock("@/components/Pets/PetAvatar", () => ({ PetAvatar: () => null }));
// Keeps the reminder alarms current (its own tests: useReminderReconcile.test.jsx); renders nothing.
jest.mock("@/components/Pets/ReminderReconciler", () => ({ ReminderReconciler: () => null }));
jest.mock("@/store/routinesStore", () => ({
  __esModule: true,
  default: { getState: () => ({ routines: [] }) },
}));
jest.mock("@/store/remindersStore", () => ({
  __esModule: true,
  default: { getState: () => ({ addReminderFromRoutine: jest.fn() }) },
}));
jest.mock("@/utils/reminderNotificationSync", () => ({
  startReminderNotificationSync: () => () => {},
}));
jest.mock("@/utils/notifications", () => ({
  getScheduledNotifications: () => Promise.resolve([]),
}));
jest.mock("@/utils/reminderGenerator", () => ({
  generateRemindersFromRoutine: () => [],
}));

import TabLayout from "./_layout";

const originalOS = Platform.OS;
const originalVersion = Platform.Version;
const setIosVersion = (v) =>
  Object.defineProperty(Platform, "Version", { value: v, configurable: true });
beforeEach(() => {
  androidScreens.length = 0;
  nativeTriggers.length = 0;
  nativeIcons.length = 0;
  capturedScreenOptions = null;
  capturedNativeProps = null;
});
afterEach(() => {
  Platform.OS = originalOS;
  setIosVersion(originalVersion);
});

// --- Shared config (platform-agnostic) -------------------------------------
describe("tabsConfig (single source of truth)", () => {
  test("the five primary tabs are intact and in order", () => {
    expect(TABS.map((t) => t.name)).toEqual([
      "index",
      "health",
      "voice",
      "services",
      "more",
    ]);
  });

  test("Services is a primary tab with a short 'Stores' label; Community is gone", () => {
    const services = TABS.find((t) => t.name === "services");
    expect(services).toBeTruthy();
    // Tab-only short label: "Tiendas y Veterinarias" truncated in the 11pt bar (F-11 / A-04).
    const key = services.titleKey.split(".")[1];
    expect(en.tabs[key]).toBe("Stores");
    expect(es.tabs[key]).toBe("Tiendas");
    // The full hub name stays available as the accessible name.
    const a11yKey = services.a11yTitleKey.split(".")[1];
    expect(en.tabs[a11yKey]).toBe("Stores & Vets");
    expect(es.tabs[a11yKey]).toBe("Tiendas y Veterinarias");
    expect(TABS.map((t) => t.name)).not.toContain("community");
  });

  // Android's JS <Tabs> shows EVERY route in app/(tabs)/ as a tab (iOS NativeTabs shows only the
  // declared triggers). A helper file left in that folder became a 6th "tabsConfig" tab on Android
  // (first Android build, 2026-12). Only the five tab routes may live there.
  test("app/(tabs)/ holds only the declared tab routes (no stray tab on Android)", () => {
    const fs = require("fs");
    const routes = fs
      .readdirSync(__dirname, { withFileTypes: true })
      .filter((e) => !/\.test\./.test(e.name) && !/^_layout\./.test(e.name))
      .filter((e) => e.isDirectory() || /\.(jsx|tsx|js|ts)$/.test(e.name))
      .map((e) => e.name.replace(/\.(jsx|tsx|js|ts)$/, ""))
      .sort();
    expect(routes).toEqual(TABS.map((t) => t.name).sort());
  });

  // 2026-12-10: Voice took the centre place; Care (route `training`) moved to the Profile menu as a root screen.
  test("the centre tab is Voice, labelled in EN and ES; Care is no longer a tab", () => {
    const centre = TABS[2];
    expect(centre.name).toBe("voice");
    expect(en.tabs[centre.titleKey.split(".")[1]]).toBe("Voice");
    expect(es.tabs[centre.titleKey.split(".")[1]]).toBe("Voz");
    // The PawPi paw from the brand kit, never a microphone or a system / icon-set paw (Tats, build 45).
    expect(centre.brand).toBe(true);
    expect(centre.sf).toBeUndefined();
    expect(centre.lucide).toBeUndefined();
    expect(centre.iconSrc).toBeTruthy();
    expect(TABS.map((t) => t.name)).not.toContain("training");
  });

  test("the last tab is Profile (the `more` folder route), not More", () => {
    const last = TABS[TABS.length - 1];
    expect(last.name).toBe("more");
    expect(last.name).not.toBe("more/index");
    expect(en.tabs[last.titleKey.split(".")[1]]).toBe("Profile");
  });
});

// --- iOS: native Liquid Glass bar ------------------------------------------
describe("iOS native tab bar", () => {
  test("renders NativeTabs triggers for every route in order", () => {
    Platform.OS = "ios";
    render(<TabLayout />);
    expect(nativeTriggers).toEqual([
      "index",
      "health",
      "voice",
      "services",
      "more",
    ]);
  });

  test("the Voz tab shows the brand paw image, coral when selected; the others keep their SF Symbols", () => {
    Platform.OS = "ios";
    render(<TabLayout />);
    const withSrc = nativeIcons.filter((p) => p.src);
    expect(withSrc).toHaveLength(1);
    expect(withSrc[0].src).toBe(TABS.find((t) => t.name === "voice").iconSrc);
    expect(withSrc[0].selectedColor).toBe("#FF6F61");
    expect(nativeIcons.filter((p) => p.sf)).toHaveLength(4);
  });

  test("is created with onScrollDown (lays out right on iOS 26), then settles on never so the Voz circle stays on it", () => {
    jest.useFakeTimers();
    try {
      Platform.OS = "ios";
      render(<TabLayout />);
      expect(capturedNativeProps?.minimizeBehavior).toBe("onScrollDown");
      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(capturedNativeProps?.minimizeBehavior).toBe("never");
    } finally {
      jest.useRealTimers();
    }
  });

  test("draws the raised coral Voz circle over the bar, and it opens the Voz tab (design A)", () => {
    Platform.OS = "ios";
    mockNavigate.mockReset();
    const { getByTestId } = render(<TabLayout />);
    const overlay = getByTestId("tab-voice-overlay");
    expect(overlay.props.accessibilityLabel).toBe(en.tabs.voice);
    fireEvent.press(overlay);
    expect(mockNavigate).toHaveBeenCalledWith("/voice");
  });

  test("does NOT set a custom background/blur on iOS 26 (system renders Liquid Glass)", () => {
    Platform.OS = "ios";
    setIosVersion("26.0");
    render(<TabLayout />);
    // Setting these would defeat the real iOS 26 material.
    expect(capturedNativeProps?.backgroundColor).toBeUndefined();
    expect(capturedNativeProps?.blurEffect).toBeUndefined();
  });

  test("iOS < 26 gets a light translucent material, never an opaque fill", () => {
    Platform.OS = "ios";
    setIosVersion("18.2");
    render(<TabLayout />);
    expect(capturedNativeProps?.blurEffect).toBe("systemUltraThinMaterialLight");
    expect(capturedNativeProps?.backgroundColor).toBeUndefined();
  });

  test("does not render the Android JS <Tabs> on iOS", () => {
    Platform.OS = "ios";
    render(<TabLayout />);
    expect(androidScreens).toHaveLength(0);
  });
});

// --- Android: existing floating-pill JS bar --------------------------------
describe("Android JS tab bar", () => {
  test("declares the same five routes in order", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    expect(androidScreens.map((s) => s.name)).toEqual([
      "index",
      "health",
      "voice",
      "services",
      "more",
    ]);
  });

  test("the Voz tab is the raised coral circle with a coral label (design A)", () => {
    Platform.OS = "android";
    const { getByTestId } = render(<TabLayout />);
    const voz = androidScreens.find((s) => s.name === "voice");
    // The coral label is the Voz tab's own: per-screen tints would recolour every tab while Voz is open (react-navigation
    // uses the FOCUSED screen's tints for the whole bar), so they must not be set (Android QA, 2026-12-12).
    expect(voz.options.tabBarActiveTintColor).toBeUndefined();
    expect(voz.options.tabBarInactiveTintColor).toBeUndefined();
    const label = render(voz.options.tabBarLabel({ focused: false, color: "#7A6254", children: "Voz", position: "below-icon" }));
    expect(StyleSheet.flatten(label.getByText("Voz").props.style).color).toBe("#FF6F61");
    // The slot is exactly react-navigation's own icon box (uikit, 31x28): any taller and "Voz"/"Voice" drops below the
    // other labels and the 62dp bar cuts it off (Tats, Android screenshot 2026-12-12). The circle overflows the slot.
    const { width, height, overflow } = voz.options.tabBarIconStyle;
    expect({ width, height }).toEqual({ width: 31, height: 28 });
    expect(overflow).toBe("visible");
    const icon = render(voz.options.tabBarIcon({ focused: false, color: "#000", size: 24 }));
    expect(icon.getByTestId("tab-voice-brand")).toBeTruthy();
    expect(getByTestId).toBeTruthy();
  });

  test("the bottom-right tab is Profile, not More/Community (2.39)", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    const titles = androidScreens.map((s) => s.title);
    expect(titles[titles.length - 1]).toBe("Profile");
    expect(titles).not.toContain("More");
    expect(titles).not.toContain("Community");
  });

  test("Stores tab shows the short label but announces the full name", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    const services = androidScreens.find((s) => s.name === "services");
    expect(services.title).toBe("Stores");
    expect(services.options.tabBarAccessibilityLabel).toBe("Stores & Vets");
    // Other tabs keep their visible label as the accessible name.
    const health = androidScreens.find((s) => s.name === "health");
    expect(health.options.tabBarAccessibilityLabel).toBeUndefined();
  });

  test("Services / More keep popToTopOnBlur (ticket 2.19)", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    const byName = Object.fromEntries(
      androidScreens.map((s) => [s.name, s.options]),
    );
    expect(byName.services.popToTopOnBlur).toBe(true);
    expect(byName.more.popToTopOnBlur).toBe(true);
    expect(byName.index.popToTopOnBlur).toBeUndefined();
  });

  test("the bar is a floating pill lifted off the bottom (ticket 2.59)", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    const bar = capturedScreenOptions.tabBarStyle;
    expect(bar.borderRadius).toBeGreaterThan(0); // rounded pill
    expect(bar.marginHorizontal).toBeGreaterThan(0); // side margins (detached)
    expect(bar.marginBottom).toBeGreaterThanOrEqual(12); // lifted above indicator
    expect(bar.borderTopWidth).toBe(0); // no top hairline
    expect(bar.elevation).toBeGreaterThan(0); // shadow/elevation
  });

  test("Android bar stays a translucent cream surface with brand-palette tints", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    expect(capturedScreenOptions.tabBarStyle.backgroundColor).toBe("transparent");
    expect(capturedScreenOptions.tabBarActiveTintColor).toBe("#FF6F61");
    expect(capturedScreenOptions.tabBarInactiveTintColor).toBe("#7A6254");
  });

  test("the bar hides while the soft keyboard is up (Android window resize)", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    expect(capturedScreenOptions.tabBarHideOnKeyboard).toBe(true);
  });

  test("has no iOS overlay on Android (the circle is the tab's own icon)", () => {
    Platform.OS = "android";
    const { queryByTestId } = render(<TabLayout />);
    expect(queryByTestId("tab-voice-overlay")).toBeNull();
  });

  test("does not render the iOS NativeTabs on Android", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    expect(nativeTriggers).toHaveLength(0);
  });

  // R5-3-01: the pill is a fixed 62dp tall, so a label that grows with Android font scale 2.0 was cut
  // off at its bottom edge. The label is capped at 1.3x, stays on one line, and keeps the tint colour.
  test("tab labels are capped at 1.3x font scale and stay on one line (fixed-height bar)", () => {
    Platform.OS = "android";
    render(<TabLayout />);
    expect(capturedScreenOptions.tabBarStyle.height).toBe(62);
    const label = capturedScreenOptions.tabBarLabel({
      focused: true,
      color: "#FF6F61",
      position: "below-icon",
      children: es.tabs.storesTab,
    });
    const { getByText } = render(label);
    const text = getByText(es.tabs.storesTab);
    expect(text.props.maxFontSizeMultiplier).toBe(1.3);
    expect(text.props.numberOfLines).toBe(1);
    expect(text.props.allowFontScaling).not.toBe(false); // still scales up to the cap
    const style = Object.assign({}, ...[text.props.style].flat(Infinity).filter(Boolean));
    expect(style.color).toBe("#FF6F61");
    expect(style.fontSize).toBe(11);
  });
});
