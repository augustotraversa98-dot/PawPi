import React from "react";
import { View, Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLORS, TYPE, SPACING, RADIUS } from "@/constants/theme";
import { PressableScale } from "@/components/ui/PressableScale";
import { trackRenderError } from "@/telemetry/track";

// Friendly fallback for ONE screen (night run 2026-12-02, PR 1). The root <ErrorBoundary> in
// _layout.jsx replaces the whole app with a full-page fallback; this one keeps the failure local to
// the screen that broke and always offers a way out ("Try again" re-mounts it, "Back" leaves).
// Copy: common.somethingWrong / common.retry / common.back (EN + ES). Never shows the error itself.
function ScreenErrorFallback({ onRetry, testID }) {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const goBack = () => {
    try {
      if (router?.canGoBack?.()) router.back();
      else router?.replace?.("/");
    } catch {
      // navigation unavailable — staying on the fallback is safe
    }
  };
  return (
    <View
      testID={testID}
      style={{
        flex: 1,
        backgroundColor: COLORS.cream,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: SPACING.xxl,
        paddingTop: insets.top,
        gap: SPACING.md,
      }}
    >
      <Text style={[TYPE.headline, { color: COLORS.warmBrown, textAlign: "center" }]}>
        {t("common.somethingWrong")}
      </Text>
      <PressableScale
        testID={`${testID}-retry`}
        accessibilityRole="button"
        onPress={onRetry}
        style={{
          backgroundColor: COLORS.coral,
          minHeight: 44,
          paddingHorizontal: SPACING.xl,
          borderRadius: RADIUS.chip,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: COLORS.cream, fontWeight: "700" }}>{t("common.retry")}</Text>
      </PressableScale>
      <PressableScale
        testID={`${testID}-back`}
        accessibilityRole="button"
        onPress={goBack}
        style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: SPACING.lg }}
      >
        <Text style={{ color: COLORS.warmBrown, fontWeight: "700" }}>{t("common.back")}</Text>
      </PressableScale>
    </View>
  );
}

export class ScreenErrorBoundary extends React.Component {
  state = { hasError: false, attempt: 0 };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    // Anonymous: only the error class name is recorded (see telemetry/track.js).
    try {
      trackRenderError(error);
    } catch {
      // telemetry must never turn a handled error into a crash
    }
  }

  handleRetry = () => {
    // Bump the key so the screen re-mounts from scratch instead of re-rendering a broken tree.
    this.setState((s) => ({ hasError: false, attempt: s.attempt + 1 }));
  };

  render() {
    const { children, testID = "screen-error" } = this.props;
    if (this.state.hasError) {
      return <ScreenErrorFallback onRetry={this.handleRetry} testID={testID} />;
    }
    return <React.Fragment key={this.state.attempt}>{children}</React.Fragment>;
  }
}

export default ScreenErrorBoundary;
