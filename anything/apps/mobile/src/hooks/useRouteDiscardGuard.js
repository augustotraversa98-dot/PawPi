import { useEffect, useRef } from "react";
import { Alert } from "react-native";
import * as ExpoRouter from "expo-router";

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
 */
export default function useDiscardGuard(dirty, t) {
  // Tests that mock expo-router without useNavigation simply get no guard.
  const useNav = typeof ExpoRouter.useNavigation === "function" ? ExpoRouter.useNavigation : () => null;
  const navigation = useNav();
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const allowedRef = useRef(false);

  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (!dirtyRef.current || allowedRef.current) return;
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
