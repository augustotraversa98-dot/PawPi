import React from "react";
import { View, Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { COLORS, TYPE, SPACING } from "@/constants/theme";
import { PawMark, Button } from "@/components/ui";
import { trackRenderError } from "@/telemetry/track";
import { reloadApp } from "@/utils/reloadApp";

// Shared on-brand fallback. A function component (not the class below) so it can use the
// useTranslation hook for EN/ES copy. `secondary` is an optional { title, onPress, testID }.
export function ErrorBoundaryFallback({ onReset, secondary, testID = "error-boundary" }) {
  const { t } = useTranslation();

  return (
    <View
      testID={testID}
      style={{
        flex: 1,
        backgroundColor: COLORS.cream,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: SPACING.xxl,
        gap: SPACING.lg,
      }}
    >
      <PawMark size={72} color={COLORS.coral} />
      <Text style={[TYPE.title2, { color: COLORS.warmBrown, textAlign: "center" }]}>
        {t("errorBoundary.title")}
      </Text>
      <Text style={[TYPE.body, { color: COLORS.mutedBrown, textAlign: "center" }]}>
        {t("errorBoundary.message")}
      </Text>
      {/* A non-full-width Button aligns itself to the start; centre it under the message (QA 2026-12-04, F-12). */}
      <Button title={t("common.retry")} onPress={onReset} fullWidth={false} style={{ alignSelf: "center" }} />
      {secondary ? (
        <Button
          title={secondary.title}
          onPress={secondary.onPress}
          variant="ghost"
          fullWidth={false}
          style={{ alignSelf: "center" }}
          testID={secondary.testID}
        />
      ) : null}
    </View>
  );
}

/**
 * Reusable top-level error boundary (AUDIT proposal #1). Catches any render/effect
 * throw in its subtree and shows a recoverable, on-brand fallback instead of a
 * white-screen crash. "Try again" resets the boundary and re-mounts the children.
 *
 * Mounted around the root Stack, it cannot navigate (the root navigator is unmounted while the
 * fallback shows), so "Try again" re-mounts the same navigation state. If the same screen throws
 * again the user would loop (round-1 A-03): from the second failure on, the fallback also offers
 * "Restart PawPi", which reloads the app at the launch gate. Route-level boundaries
 * (RouteErrorBoundary, exported from the tab layouts) catch most screen crashes first.
 */
export class ErrorBoundary extends React.Component {
  state = { hasError: false, failures: 0 };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error("[ErrorBoundary] caught render error:", error, errorInfo);
    this.setState((s) => ({ failures: s.failures + 1 }));
    // Anonymous telemetry (additive): only the error class name is recorded, never the message/stack.
    trackRenderError(error);
  }

  handleReset = () => {
    this.setState({ hasError: false });
  };

  handleRestart = () => {
    reloadApp();
  };

  render() {
    if (this.state.hasError) {
      return (
        <RestartAwareFallback
          onReset={this.handleReset}
          onRestart={this.state.failures > 1 ? this.handleRestart : null}
        />
      );
    }
    return this.props.children;
  }
}

function RestartAwareFallback({ onReset, onRestart }) {
  const { t } = useTranslation();
  return (
    <ErrorBoundaryFallback
      onReset={onReset}
      secondary={
        onRestart
          ? { title: t("errorBoundary.restart"), onPress: onRestart, testID: "error-boundary-restart" }
          : null
      }
    />
  );
}

/**
 * Route-level boundary for expo-router: `export { RouteErrorBoundary as ErrorBoundary }` from a
 * route/layout file. expo-router wraps that route in its own <Try>, which renders INSIDE the root
 * Stack, so this fallback can still navigate. "Go home" replaces the broken route with the launch
 * gate ("/"), which re-checks the session and redirects to a fresh tab shell — the crashing
 * navigation state is discarded instead of re-mounted. Props come from expo-router: { error, retry }.
 */
export function RouteErrorBoundary({ error, retry }) {
  const { t } = useTranslation();
  const router = useRouter();
  const reported = React.useRef(null);
  React.useEffect(() => {
    if (!error || reported.current === error) return;
    reported.current = error;
    try {
      trackRenderError(error);
    } catch {
      // telemetry must never turn a handled error into a crash
    }
  }, [error]);
  const goHome = () => {
    try {
      router.replace("/");
    } catch {
      // navigation unavailable — staying on the fallback is safe
    }
  };
  return (
    <ErrorBoundaryFallback
      testID="route-error-boundary"
      onReset={() => retry?.()}
      secondary={{ title: t("errorBoundary.goHome"), onPress: goHome, testID: "route-error-boundary-home" }}
    />
  );
}

export default ErrorBoundary;
