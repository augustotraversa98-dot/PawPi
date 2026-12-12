// Single source of truth for the five primary bottom tabs (Liquid Glass redesign).
// BOTH the iOS native tab bar (expo-router/unstable-native-tabs) and the Android
// JS <Tabs> render from this array, so the route names, order, labels and icons
// stay in lockstep across platforms and are asserted once in _layout.test.jsx.
//
// Route `name` values are load-bearing: deep links and tests depend on them —
// never rename them here (index / health / voice / services / more).
//
// The centre tab is VOICE (2026-12-10): talk to log, remind and keep appointments. It replaced the
// "Care" tab (route `training`), which moved to the Profile menu as the root-level /training screen —
// the same URL, so an old pawpi://training link still opens it.
//
//   titleKey  — i18n key for the tab label (t(titleKey))
//   a11yTitleKey — optional i18n key for the full accessible name when the label is shortened
//   sf        — SF Symbol (iOS native tabs), unselected state
//   sfActive  — SF Symbol shown when the tab is selected (iOS 26 scroll-edge tint
//               applies to it); falls back to `sf` when there's no filled variant
//   lucide    — the lucide-react-native glyph used by the Android JS bar
//   brand     — the tab is the PawPi paw, never a system or icon-set glyph (brand kit: no third-party paw icon):
//               both bars show the raised coral Voz circle (components/VozCenterButton); on iOS it is an overlay on the
//               system bar, whose own slot gets the transparent `iconSrc`.

import { Home, HeartPulse, Stethoscope, User } from "lucide-react-native";

export const TABS = [
  {
    name: "index",
    titleKey: "tabs.feed",
    sf: "house",
    sfActive: "house.fill",
    lucide: Home,
  },
  {
    name: "health",
    titleKey: "tabs.health",
    sf: "heart.text.square",
    sfActive: "heart.text.square.fill",
    lucide: HeartPulse,
  },
  {
    name: "voice",
    titleKey: "tabs.voice",
    // The PawPi paw, not a microphone (Tats, build 45): the centre tab is the brand's own button. Since design A
    // (2026-12-12) it is a raised coral circle drawn by the app over the bar (components/VozCenterButton), so the native
    // iOS slot gets a transparent icon of the same size and the circle covers it.
    brand: true,
    iconSrc: require("../../assets/images/tab-voice-empty.png"),
  },
  {
    name: "services",
    // Short tab-only label ("Stores" / "Tiendas"): "Tiendas y Veterinarias" truncated in the
    // 11pt bar on 360dp phones and at font scale 1.3 (F-11 / A-04). Screen readers still get
    // the full "Stores & Vets" name via a11yTitleKey.
    titleKey: "tabs.storesTab",
    a11yTitleKey: "tabs.storesVets",
    sf: "stethoscope",
    sfActive: "stethoscope", // no distinct filled variant in SF Symbols
    lucide: Stethoscope,
  },
  {
    name: "more",
    titleKey: "tabs.profile",
    // Profile: native tabs can't host the <PetAvatar> component, so we use a paw
    // SF Symbol on iOS (reliable tinting + scroll-edge). The Android JS bar keeps
    // the pet-photo avatar via ProfileTabIcon (see _layout.jsx).
    sf: "pawprint.circle",
    sfActive: "pawprint.circle.fill",
    lucide: User,
  },
];

export default TABS;
