// Speak a short status line through VoiceOver / TalkBack ("Link copied", "Couldn't load").
// iOS has no live regions, so a visual-only change (a label flipping to "Copied", an error block appearing)
// is silent there unless announced. No-op when the platform shim lacks the API or the text is empty.
import { AccessibilityInfo } from "react-native";

export function announce(message) {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return;
  try {
    AccessibilityInfo?.announceForAccessibility?.(text);
  } catch {
    // never let an a11y nicety break the action that triggered it
  }
}

export default announce;
