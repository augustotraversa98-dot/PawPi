import React from "react";
import { View, Text, ScrollView, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Redirect, useRouter } from "expo-router";
import { useAuthModal, useAuthStore } from "@/utils/auth/store";
import { useTranslation } from "react-i18next";
import { COLORS, TYPE, SPACING } from "@/constants/theme";
import { Button, PressableScale, PawMark } from "@/components/ui";
import { useSocialProviders } from "@/utils/auth/useSocialProviders";
import { SocialSignInButtons } from "@/components/auth/SocialSignInButtons";
import {
  didForceStartupFallback,
  didLastBootStall,
  lastBootSummary,
} from "../../__create/boot-trace";
import { trackFunnel } from "@/telemetry/track";

export default function WelcomeScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // Short phones (iPhone SE / 8 at 667 pt, many Android phones at 640 dp, or any phone with a large text size) pushed
  // "Log in" and "Forgot password?" below the fold, so a returning owner saw only "Create account". Below this height
  // the logo block is tighter so both buttons show on the first screen.
  const { height: windowHeight } = useWindowDimensions();
  const compact = windowHeight < 760;
  const router = useRouter();
  const { open } = useAuthModal();
  const setAuth = useAuthStore((s) => s.setAuth);
  const auth = useAuthStore((s) => s.auth);
  const isReady = useAuthStore((s) => s.isReady);
  const { showGoogle, showApple } = useSocialProviders();

  // Anonymous funnel: activation / welcome_view (once per install).
  React.useEffect(() => {
    trackFunnel("activation", "welcome_view", { once: true });
  }, []);

  // Native Apple / system-browser Google both resolve to { jwt, user }; store it exactly like the
  // email/password path, then hand off to the EntryPoint (via the auth-success screen) which owns
  // the new-account→onboarding vs returning→feed decision.
  const handleSocialAuthenticated = ({ jwt, user }) => {
    setAuth({ jwt, user });
    trackFunnel("activation", "auth_done", { once: true });
    router.replace("/auth/expo-web-success");
  };

  // Startup diagnostic (boot breadcrumbs): only visible when this launch
  // needed the hard fallback or the previous launch stalled. A milestone code
  // for TestFlight debugging — never an error message or stack trace.
  let startupDiagnostic = null;
  try {
    if (didForceStartupFallback() || didLastBootStall()) {
      startupDiagnostic = lastBootSummary() || "startup fallback used this launch";
    }
  } catch (_err) {
    startupDiagnostic = null;
  }

  const handleCreateAccount = () => {
    open({ mode: "signup" });
  };

  const handleLogin = () => {
    open({ mode: "signin" });
  };

  // Password recovery runs on the same web surface as sign-in/sign-up: the auth modal builds
  // `${baseURL}/account/${mode}`, so this opens the real /account/forgot-password screen (backed by
  // POST /api/account/forgot-password). Until now that screen was only reachable via the link on
  // the sign-in page — an owner who couldn't get past login had to guess it was in there.
  const handleForgotPassword = () => {
    open({ mode: "forgot-password" });
  };

  const handleVetAccess = () => {
    router.push("/vet-business-access");
  };

  // Welcome is for signed-out people only. A live session (e.g. back from the pawpi://auth-callback Google return,
  // or a sign-in that finished while this screen stayed underneath) goes to the EntryPoint, which picks feed,
  // onboarding or business. Without this the buttons here open a sign-in window that can never show.
  if (isReady && auth) {
    return <Redirect href="/" />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + SPACING.xl,
          paddingBottom: insets.bottom + SPACING.huge,
          paddingHorizontal: SPACING.xxl,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Vet/Business Access Link */}
        <PressableScale
          onPress={handleVetAccess}
          style={{
            alignSelf: "flex-end",
            marginBottom: compact ? SPACING.lg : SPACING.huge,
          }}
        >
          <Text
            style={[
              TYPE.subhead,
              {
                color: COLORS.coral,
                textDecorationLine: "underline",
              },
            ]}
          >
            {t("welcome.vetAccessLink")}
          </Text>
        </PressableScale>

        {/* Logo/Icon */}
        <View
          style={{
            alignItems: "center",
            marginTop: compact ? SPACING.sm : 60,
            marginBottom: compact ? SPACING.xl : SPACING.huge,
          }}
        >
          <PawMark size={compact ? 80 : 112} color={COLORS.coral} style={{ marginBottom: compact ? SPACING.md : SPACING.xl }} />
          <Text
            style={[
              TYPE.largeTitle,
              {
                fontSize: 36,
                color: COLORS.warmBrown,
                letterSpacing: -1,
              },
            ]}
          >
            PawPi
          </Text>
        </View>

        {/* Tagline */}
        <Text
          style={[
            TYPE.body,
            {
              fontSize: 18,
              color: COLORS.mutedBrown,
              textAlign: "center",
              lineHeight: 28,
              marginBottom: compact ? SPACING.xl : 60,
              paddingHorizontal: SPACING.xl,
            },
          ]}
        >
          {t("welcome.tagline")}
        </Text>

        {/* Spacer to push buttons down */}
        <View style={{ flex: 1 }} />

        {/* Buttons */}
        <View style={{ gap: SPACING.lg, marginTop: compact ? SPACING.lg : SPACING.huge }}>
          {/* Create Account Button */}
          <Button
            title={t("welcome.createAccount")}
            variant="primary"
            size="lg"
            trackId="welcome_signup"
            onPress={handleCreateAccount}
          />

          {/* Log In Button */}
          <Button
            title={t("welcome.logIn")}
            variant="secondary"
            size="lg"
            trackId="welcome_signin"
            onPress={handleLogin}
          />

          {/* Social sign-in (only rendered when a provider is actually configured + supported) */}
          <SocialSignInButtons
            showGoogle={showGoogle}
            showApple={showApple}
            onAuthenticated={handleSocialAuthenticated}
          />

          {/* Forgot password */}
          <PressableScale
            onPress={handleForgotPassword}
            accessibilityRole="button"
            accessibilityLabel={t("welcome.forgotPassword")}
            style={{ alignSelf: "center", paddingVertical: SPACING.sm }}
          >
            <Text
              style={[
                TYPE.subhead,
                { color: COLORS.mutedBrown, textDecorationLine: "underline" },
              ]}
            >
              {t("welcome.forgotPassword")}
            </Text>
          </PressableScale>
        </View>

        {startupDiagnostic ? (
          <Text
            style={{
              marginTop: 16,
              fontSize: 11,
              color: "#B9A79A",
              textAlign: "center",
            }}
          >
            Startup diagnostic: {startupDiagnostic}
          </Text>
        ) : null}

      </ScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
