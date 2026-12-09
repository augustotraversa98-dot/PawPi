// ErrorState — the canonical "this failed to load" block (consistency audit S-01/S-02).
// A failed query must never read as an empty list ("no lost pets nearby", "no allergies recorded"):
// show a friendly line and a Retry. Strings default to the shared `common.somethingWrong` /
// `common.retry` keys (EN + ES); pass `message` for a context-specific line.

import React, { useEffect } from "react";
import { View, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/theme";
import { PressableScale } from "./PressableScale";
import { announce } from "@/utils/a11yAnnounce";

export function ErrorState({ onRetry, message, testID = "error-state", style }) {
  const { t } = useTranslation();
  const text = message || t("common.somethingWrong");
  // A load failure that replaces a list must be heard, not just seen: one announcement (VoiceOver + TalkBack)
  // when the error first appears or its text changes. (No live region too — TalkBack would read it twice.)
  useEffect(() => {
    announce(text);
  }, [text]);
  return (
    <View testID={testID} style={[{ alignItems: "center", padding: 24 }, style]}>
      <Text style={{ textAlign: "center", color: COLORS.mutedBrown, fontSize: 14, lineHeight: 20 }}>
        {text}
      </Text>
      {onRetry ? <RetryButton testID={`${testID}-retry`} onPress={onRetry} /> : null}
    </View>
  );
}

// The coral "Retry" pill on its own, for error panels that keep their own title/icon.
export function RetryButton({ onPress, testID = "retry-button" }) {
  const { t } = useTranslation();
  return (
    <PressableScale
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      style={{
        marginTop: 12,
        minHeight: 44,
        paddingHorizontal: 20,
        borderRadius: 20,
        backgroundColor: COLORS.coral,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: COLORS.cream, fontWeight: "700" }}>{t("common.retry")}</Text>
    </PressableScale>
  );
}

export default ErrorState;
