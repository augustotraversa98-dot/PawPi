import { useCallback, useRef } from "react";
import { Alert, Keyboard } from "react-native";
import { useTranslation } from "react-i18next";

// Discard guard for forms (generalised from the #951 Vet Record guard, device finding F-17).
//
// Android hardware Back on a Modal calls `onRequestClose`; a form that wires that straight to
// `onClose` throws away whatever was typed with no warning (and Android has no undo). With the
// keyboard up the first Back is eaten by the keyboard itself, so the order on a real phone is:
// Back #1 hides the keyboard, Back #2 asks here.
//
// useDiscardGuard({ isDirty, onClose, busy }) returns `requestClose`: wire it to BOTH the Modal's
// onRequestClose and the header X.
//   - busy (a save in flight): ignored, like a disabled X (the save finishes and closes on its own).
//   - not dirty: closes at once (an untouched form never nags).
//   - dirty: "Discard changes?" with Keep editing (cancel) / Discard (destructive → onClose).
// `isDirty` may be a boolean or a function (read at press time, so it never goes stale).
export default function useDiscardGuard({ isDirty, onClose, busy = false, title, body } = {}) {
  const { t } = useTranslation();
  // One prompt at a time: Back pressed twice quickly must not stack two alerts.
  const askingRef = useRef(false);
  return useCallback(() => {
    if (busy) return;
    const dirty = typeof isDirty === "function" ? !!isDirty() : !!isDirty;
    if (!dirty) {
      onClose?.();
      return;
    }
    if (askingRef.current) return;
    askingRef.current = true;
    Keyboard.dismiss?.();
    const done = () => {
      askingRef.current = false;
    };
    Alert.alert(title || t("leftoverUi.discardTitle"), body || t("leftoverUi.discardBody"), [
      { text: t("leftoverUi.keepEditing"), style: "cancel", onPress: done },
      {
        text: t("leftoverUi.discardConfirm"),
        style: "destructive",
        onPress: () => {
          done();
          onClose?.();
        },
      },
    ], { cancelable: true, onDismiss: done });
  }, [busy, isDirty, onClose, title, body, t]);
}
