import { Keyboard } from "react-native";

// Android Back inside a Modal goes to the Modal even while the keyboard is up, so one Back closed a sheet (and threw away
// a half-typed comment) or jumped straight to "Discard changes?" instead of just hiding the keyboard (Android QA
// 2026-12-12, R2-01 / R2-04). Wrap a Modal's onRequestClose with this: the first Back hides the keyboard, the next one
// asks the sheet to close (which is where a form's discard guard asks before dropping text). Only for onRequestClose:
// an on-screen X keeps closing in one tap.
export function keyboardFirstBack(onRequestClose) {
  if (!onRequestClose) return onRequestClose;
  return (...args) => {
    if (Keyboard.isVisible?.()) {
      Keyboard.dismiss();
      return;
    }
    onRequestClose(...args);
  };
}

export default keyboardFirstBack;
