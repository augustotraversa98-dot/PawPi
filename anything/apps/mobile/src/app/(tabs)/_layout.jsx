import { Tabs } from "expo-router";
import {
  NativeTabs,
  Icon,
  Label,
} from "expo-router/unstable-native-tabs";
import { useEffect, useState } from "react";
import { View, Text, StyleSheet, Platform, PlatformColor } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { PetAvatar } from "@/components/Pets/PetAvatar";
import { GlassSurface } from "@/components/ui";
import { VozCircle, VozIosOverlay } from "@/components/VozCenterButton";
import {
  COLORS,
  RADIUS,
  MATERIALS,
  ELEVATION,
  BLUR,
} from "@/constants/theme";
import { TABS } from "@/constants/tabsConfig";
import { legacyTabBarBlur } from "@/utils/tabBarGlass";
import "@/i18n"; // ensure i18n is initialized wherever the tabs render (ticket 2.29)

// The Profile tab icon is the active pet's PHOTO (ticket 2.60) — a small circular
// avatar with an active-state coral ring; falls back to the neutral paw/dog glyph
// (2.55) when there's no photo or no pet.
//
// NOTE: this custom-component icon is ANDROID-ONLY. The iOS Liquid Glass native
// tab bar can't host an arbitrary React component as an icon (it takes SF Symbols
// or an image source), so on iOS the Profile tab uses the `pawprint.circle` SF
// Symbol from tabsConfig instead (see the native branch below).
function ProfileTabIcon({ focused }) {
  // useCurrentPet may be loading / have no pet — that's fine: PetAvatar always
  // renders (photo → initials → paw glyph), so this never returns null or throws
  // and the tab always has a valid icon regardless of pet/loading state.
  const { data: currentPet } = useCurrentPet();
  return (
    <View
      style={{
        borderWidth: 2,
        borderColor: focused ? COLORS.coral : "transparent",
        borderRadius: 16,
        padding: 1,
      }}
    >
      <PetAvatar
        uri={currentPet?.avatar_url || undefined}
        name={currentPet?.name}
        size={24}
      />
    </View>
  );
}
// The centre Voz tab on Android, design A (Tats, 2026-12-12): the raised coral circle with the cream brand paws
// (VozCircle). The icon slot keeps EXACTLY the footprint react-navigation gives every other tab icon (31x28dp, its
// "uikit" icon box), so "Voz"/"Voice" sits on the same line as the other labels: a 32dp slot pushed it 4dp lower and
// the 62dp bar cut its bottom off (Tats, Android screenshot 2026-12-12). The circle is drawn centred on the slot and
// lifted so it sits over the top edge of the bar (overflow is visible on the bar and its items).
const VOZ_SLOT = { width: 31, height: 28 };
const VOZ_LIFT = -22;
function BrandTabIcon() {
  return (
    <View style={{ ...VOZ_SLOT, alignItems: "center", justifyContent: "center", overflow: "visible" }}>
      <View
        testID="tab-voice-brand"
        style={{ position: "absolute", transform: [{ translateY: VOZ_LIFT }] }}
      >
        <VozCircle />
      </View>
    </View>
  );
}
import useRoutinesStore from "@/store/routinesStore";
import { getScheduledNotifications } from "@/utils/notifications";
import { generateRemindersFromRoutine } from "@/utils/reminderGenerator";
import useRemindersStore from "@/store/remindersStore";
import { syncLocaleToServer } from "@/i18n/localePreference";
import { syncTimezoneToServer } from "@/i18n/timezoneSync";
import { useAuthStore } from "@/utils/auth/store";
import { ReminderReconciler } from "@/components/Pets/ReminderReconciler";

// Route-level crash fallback (round-2 A-03): renders inside the root Stack, so besides "Try again"
// it can offer "Go home" (back through the launch gate) instead of looping on the root boundary.
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";

// popToTopOnBlur (ticket 2.19) only applies to the Android JS bar. On iOS the
// native tab bar uses Apple's standard behavior (re-tap an active tab to pop its
// stack to root) — see LIQUID_GLASS_AUDIT.md §4a (approved).
const POP_TO_TOP_ON_BLUR = new Set(["services", "more"]);

// iOS 26 Liquid Glass native tab bar. The system renders the refractive glass
// material, the scroll-edge effect and the scroll-to-minimize behavior — so on iOS 26+
// we deliberately set NO backgroundColor/blurEffect (they would defeat the real material).
// iOS < 26 has no glass: there `legacyTabBarBlur()` asks for a light, ultra-thin
// translucent system material (never an opaque fill). The bar is kept LIGHT in dark mode
// by `forceLightAppearance()` in the root layout (the app has no dark theme), which is what
// stops it reading as a black bar under the cream screens (QA 2026-10-16 bug 10).
// Colors use semantic PlatformColor so the inactive label/icon adapts to
// light/dark automatically; the selected tint is the PawPi coral.
// The bar is CREATED with "onScrollDown" and switched to "never" right after. Created with "never" (or "automatic"), the
// iOS 26 system bar lays its items out wrong on about half of cold launches: unselected labels drop and clip, "Tiendas"
// truncates, a ghost of the label stays under the selected tab (build 49; 12 of 12 clean in the iOS 26.5 simulator with
// this switch). "never" is still what it settles on: the raised Voz circle (VozIosOverlay) can't follow a minimized bar.
const MINIMIZE_SETTLE_MS = 500;

function NativeGlassTabs() {
  const { t } = useTranslation();
  const [minimizeBehavior, setMinimizeBehavior] = useState("onScrollDown");
  useEffect(() => {
    const id = setTimeout(() => setMinimizeBehavior("never"), MINIMIZE_SETTLE_MS);
    return () => clearTimeout(id);
  }, []);
  return (
    <View style={{ flex: 1 }}>
    <NativeTabs
      // No shrink-on-scroll once settled (see MINIMIZE_SETTLE_MS).
      minimizeBehavior={minimizeBehavior}
      blurEffect={legacyTabBarBlur()}
      iconColor={{
        default: PlatformColor("secondaryLabel"),
        selected: COLORS.coral,
      }}
      labelStyle={{
        default: { color: PlatformColor("secondaryLabel") },
        selected: { color: COLORS.coral },
      }}
    >
      {TABS.map((tab) => (
        <NativeTabs.Trigger key={tab.name} name={tab.name}>
          <Label>{t(tab.titleKey)}</Label>
          {tab.iconSrc ? (
            // An empty (transparent) icon: the raised coral Voz circle is drawn over this slot by VozIosOverlay.
            <Icon src={tab.iconSrc} selectedColor={COLORS.coral} />
          ) : (
            <Icon
              sf={{ default: tab.sf, selected: tab.sfActive }}
              selectedColor={COLORS.coral}
            />
          )}
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
    <VozIosOverlay />
    </View>
  );
}

const TAB_LABEL_MAX_FONT_SCALE = 1.3;
const TAB_LABEL_STYLE = { fontSize: 11, fontWeight: "600", letterSpacing: 0.2 };

// The bar has a fixed 62dp height, so its label can't grow with the system font size: at Android font scale ~1.4+ the
// label was cut off at the bottom of the pill. Cap it like the native iOS bar does (labels still scale up to 1.3x) and
// keep it on one line.
function renderAndroidTabLabel({ color, children, position }) {
  return (
    <Text
      numberOfLines={1}
      maxFontSizeMultiplier={TAB_LABEL_MAX_FONT_SCALE}
      style={[TAB_LABEL_STYLE, { color, textAlign: "center" }, position === "beside-icon" ? { marginStart: 5 } : null]}
    >
      {children}
    </Text>
  );
}

// Android keeps the existing floating-pill JS bar (expo-blur GlassSurface). Do
// NOT ship NativeTabs on Android. The Profile tab keeps its live pet-photo avatar.
function AndroidGlassTabs() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Android resizes the window for the soft keyboard, which lifts this in-flow bar
        // (62dp + margin) on top of the keyboard and squeezes the form being typed into
        // (Edit profile, Stores search). Hide it while the keyboard is up, as iOS does.
        tabBarHideOnKeyboard: true,
        // Floating Instagram-style pill (ticket 2.59): a rounded bar with side
        // margins lifted off the bottom edge (above the home indicator). Kept
        // IN-FLOW (margins reserve its footprint) rather than position:absolute,
        // so it never covers the last row of scrolling content.
        //
        // Liquid Glass (2.77): the fill is a translucent expo-blur surface
        // (tabBarBackground) so content diffuses softly behind the bar. The frame
        // itself is transparent so the blur shows; GlassSurface falls back to a
        // solid cream fill under Reduce Transparency.
        tabBarStyle: {
          marginHorizontal: 16,
          marginBottom: Math.max(insets.bottom, 12),
          height: 62,
          borderRadius: RADIUS.bar,
          backgroundColor: "transparent",
          borderTopWidth: 0,
          borderWidth: 0,
          paddingBottom: 0,
          paddingTop: 8,
          // The raised Voz circle extends above the bar.
          overflow: "visible",
          ...ELEVATION.lg,
        },
        tabBarBackground: () => (
          <GlassSurface
            intensity={BLUR.thick}
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: RADIUS.bar,
                borderWidth: 1,
                borderColor: MATERIALS.glassBorder,
              },
            ]}
          />
        ),
        tabBarActiveTintColor: COLORS.coral,
        // Muted brand brown (was an off-palette #B5947F at ~2.8:1 on cream; this is ~5:1).
        tabBarInactiveTintColor: COLORS.mutedBrown,
        tabBarItemStyle: {
          paddingVertical: 4,
        },
        tabBarLabelStyle: TAB_LABEL_STYLE,
        tabBarLabel: renderAndroidTabLabel,
      }}
    >
      {TABS.map((tab) => {
        const LucideIcon = tab.lucide;
        return (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              title: t(tab.titleKey),
              ...(tab.a11yTitleKey
                ? { tabBarAccessibilityLabel: t(tab.a11yTitleKey) }
                : {}),
              tabBarIcon:
                tab.name === "more"
                  ? ({ focused }) => <ProfileTabIcon focused={focused} />
                  : tab.brand
                    ? () => <BrandTabIcon />
                    : ({ color }) => <LucideIcon color={color} size={23} />,
              // The brand tab's label stays coral, so the raised paw and its word read as one button. Done in its own label,
              // NOT with tabBarActive/InactiveTintColor: react-navigation colours EVERY tab with the focused tab's tints, so
              // on Voz all the other tabs turned coral and elsewhere "Voz" turned brown (Android QA, 2026-12-12).
              ...(tab.brand
                ? {
                    tabBarLabel: (props) => renderAndroidTabLabel({ ...props, color: COLORS.coral }),
                    tabBarIconStyle: { ...VOZ_SLOT, overflow: "visible" },
                  }
                : {}),
              // Safety net (ticket 2.19): leaving Services / More pops their stack
              // to root so they never reopen on a stale pushed screen.
              ...(POP_TO_TOP_ON_BLUR.has(tab.name)
                ? { popToTopOnBlur: true }
                : {}),
            }}
          />
        );
      })}
    </Tabs>
  );
}

export default function TabLayout() {
  // FF1: once the authenticated pet shell mounts (i.e. on login/app entry), mirror the
  // app's resolved locale to the server so digest/win-back emails match. Best-effort.
  const authUserId = useAuthStore((s) => s.auth?.user?.id);
  useEffect(() => {
    // Skips the PUT when this account already synced this language (see syncLocaleToServer).
    syncLocaleToServer({ userKey: authUserId });
    // Notifications v2: tell the server the device time zone (no-op server-side until its flag is on).
    syncTimezoneToServer();
  }, [authUserId]);
  useEffect(() => {
    // Initialize reminders from routines on app start
    const routinesStore = useRoutinesStore.getState();
    const remindersStore = useRemindersStore.getState();

    // Generate reminders from all active routines
    const reminders = routinesStore.routines
      .filter((routine) => routine.isActive)
      .flatMap((routine) => generateRemindersFromRoutine(routine));

    // Schedule them, then (DEV only) confirm how many OS notifications landed.
    Promise.all(
      reminders.map((reminder) =>
        remindersStore.addReminderFromRoutine(reminder),
      ),
    )
      .then(async () => {
        if (__DEV__) {
          const scheduled = await getScheduledNotifications();
          console.log(`[notifications] scheduled count: ${scheduled.length}`);
        }
      })
      // (AUDIT A-29) Don't leave the scheduling promise unhandled — a rejection
      // here otherwise surfaced as an unhandled-rejection warning at startup.
      .catch((err) => {
        console.warn("[notifications] reminder scheduling failed:", err?.message);
      });

    // The reminder-notification sync is started once, by the root layout (src/app/_layout.jsx). It used to be started a
    // second time here, which doubled its 60 s interval (perf audit 2026-10-23, F1.4).
  }, []);

  // Platform split: iOS gets the native Liquid Glass tab bar; Android keeps the
  // existing JS floating-pill bar. Never mix NativeTabs and <Tabs> in one tree.
  return (
    <>
      <ReminderReconciler />
      {Platform.OS === "ios" ? <NativeGlassTabs /> : <AndroidGlassTabs />}
    </>
  );
}
