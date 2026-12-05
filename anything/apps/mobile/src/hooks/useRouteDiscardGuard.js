import { useEffect, useRef } from "react";
import { Alert } from "react-native";
import * as ExpoRouter from "expo-router";

// Route-screen discard guard (navigation `beforeRemove`). Sheets/modals use hooks/useDiscardGuard (onRequestClose).
// "Discard changes?" for forms (same copy + order as the #951 AddVetRecordModal guard).
// `onDiscard` runs only when the person confirms; "Keep editing" leaves everything as it is.
export function confirmDiscard(t, onDiscard) {
  Alert.alert(t("common.discardTitle"), t("common.discardBody"), [
    { text: t("common.keepEditing"), style: "cancel" },
    { text: t("common.discardConfirm"), style: "destructive", onPress: onDiscard },
  ]);
}

/**
 * Route screens: while `dirty`, leaving the screen (Android Back, the iOS swipe, a header back
 * button calling router.back()) asks to discard first. Uses the navigator's `beforeRemove`, so
 * every way out is covered by one listener. Call `allowLeave()` right before a successful save
 * navigates away, so the save itself is never stopped by the prompt.
 *
 * `options.busy` (a save in flight): leaving is ignored, like a disabled Back button. Otherwise Back
 * mid-save (and "Discard") left the screen, and the save's own `router.back()` then popped the screen
 * underneath too (or closed the app when there was none).
 */
export default function useRouteDiscardGuard(dirty, t, { busy = false } = {}) {
  // Tests that mock expo-router without useNavigation simply get no guard.
  const useNav = typeof ExpoRouter.useNavigation === "function" ? ExpoRouter.useNavigation : () => null;
  const navigation = useNav();
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const allowedRef = useRef(false);

  // iOS native-stack cannot cancel an interactive swipe-back once it starts, so `beforeRemove` would only
  // ask after the screen is gone. Turn the swipe off while there is something to lose; Back/X still ask.
  useEffect(() => {
    navigation?.setOptions?.({ gestureEnabled: !dirty && !busy });
  }, [navigation, dirty, busy]);

  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (allowedRef.current) return;
      if (busyRef.current) {
        event.preventDefault();
        return;
      }
      if (!dirtyRef.current) return;
      event.preventDefault();
      confirmDiscard(t, () => {
        allowedRef.current = true;
        navigation.dispatch(event.data.action);
      });
    });
    return () => (typeof unsubscribe === "function" ? unsubscribe() : undefined);
  }, [navigation, t]);

  return {
    allowLeave: () => {
      allowedRef.current = true;
    },
  };
}
