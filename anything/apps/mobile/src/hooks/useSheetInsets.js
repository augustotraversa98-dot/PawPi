import { createContext, useContext } from "react";
import { Platform } from "react-native";
import * as SafeArea from "react-native-safe-area-context";

// Safe-area insets for content drawn inside an RN <Modal>.
//
// SDK 54 is edge-to-edge on Android and RN 0.81 makes every Modal draw under the status bar and
// the navigation bar there, so a bottom sheet needs `insets.bottom` under its last button and a
// `presentationStyle="pageSheet"` modal (a FULL-SCREEN window on Android) needs `insets.top`
// above its header. On iOS a pageSheet already starts below the status bar, so its top inset is 0.
//
// Reads the context directly (not useSafeAreaInsets) so a sheet rendered without a
// SafeAreaProvider (unit tests, a module mock) falls back to zero instead of throwing.
const ZERO = Object.freeze({ top: 0, bottom: 0, left: 0, right: 0 });
const NoInsetsContext = createContext(null);

export function useSafeInsetsOrZero() {
  const ctx = SafeArea.SafeAreaInsetsContext ?? NoInsetsContext;
  return useContext(ctx) ?? ZERO;
}

export function usePageSheetTopInset() {
  const insets = useSafeInsetsOrZero();
  return Platform.OS === "android" ? insets.top : 0;
}
