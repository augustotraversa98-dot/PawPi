import React, { useCallback, useEffect, useState } from "react";
import { View, Text, AccessibilityInfo } from "react-native";
import { COLORS } from "@/constants/theme";

// How long a confirmation stays on screen.
export const NOTICE_MS = 2500;

// A short confirmation ("Changes saved", "Marked as done") that goes away by itself. It replaces pop-ups the person had
// to dismiss with OK after every save on the core reminders flow. Errors and questions still use a dialog.
//   const [notice, showNotice] = useInlineNotice();
//   showNotice(t("..."));
//   <InlineNotice notice={notice} bottom={…} />
export function useInlineNotice() {
  const [notice, setNotice] = useState(null);
  const showNotice = useCallback((text) => {
    if (!text) return;
    setNotice({ text, at: Date.now() });
    AccessibilityInfo.announceForAccessibility?.(text);
  }, []);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return [notice, showNotice];
}

export default function InlineNotice({ notice, bottom = 24, left = 20, right = 20, testID = "inline-notice" }) {
  if (!notice) return null;
  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={{ position: "absolute", left, right, bottom, alignItems: "flex-start" }}
    >
      <View style={{ backgroundColor: COLORS.warmBrown, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 16 }}>
        <Text style={{ color: COLORS.cream, fontSize: 14, fontWeight: "700" }}>{notice.text}</Text>
      </View>
    </View>
  );
}
