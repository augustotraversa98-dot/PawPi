import React, { useEffect, useRef, useState } from "react";
import { COLORS } from "@/constants/theme";
import { View, Pressable, Platform } from "react-native";
import { router } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { create } from "zustand";
import { useCallback, useMemo } from "react";
import { AuthWebView } from "./AuthWebView";
import { AuthSocialPanel } from "./AuthSocialPanel";
import { useAuthStore, useAuthModal } from "./store";
import { trackFunnel } from "@/telemetry/track";
import { useFormTelemetry } from "@/telemetry/useFormTelemetry";
import { translate } from "@/utils/appAlert";
import { SheetModal } from "@/components/SheetModal";

export const SOCIAL_HIDE_SCROLL_Y = 72;
export const SOCIAL_SHOW_SCROLL_Y = 16;

/**
 * This component renders a modal for authentication purposes.
 * To show it programmatically, you should either use the `useRequireAuth` hook or the `useAuthModal` hook.
 */
export const AuthModal = () => {
  const { isOpen, mode, close } = useAuthModal();
  const { auth } = useAuthStore();

  const snapPoints = useMemo(() => ["100%"], []);
  const proxyURL = process.env.EXPO_PUBLIC_PROXY_BASE_URL;
  const baseURL = process.env.EXPO_PUBLIC_BASE_URL;

  // Anonymous telemetry (additive): the sign-in / sign-up entry is a form (view / complete / abandon), and
  // opening it is the activation funnel's signup_or_oauth_start.
  const isCredentialsMode = mode === "signup" || mode === "signin";
  const formTelemetry = useFormTelemetry(mode === "signin" ? "sign_in" : "sign_up", {
    active: isOpen && isCredentialsMode,
    step: "entry",
  });
  useEffect(() => {
    if (isOpen && isCredentialsMode) {
      trackFunnel("activation", "signup_or_oauth_start", { once: true });
    }
  }, [isOpen, isCredentialsMode]);

  // Which account page the window is showing: Apple and Google belong under sign-in and sign-up, not password reset.
  const [pageURL, setPageURL] = useState(null);
  useEffect(() => {
    if (!isOpen) setPageURL(null);
  }, [isOpen]);
  // Apple and Google sit in a panel under the page. Once the person scrolls into the form, the panel steps aside so it
  // never hides the terms checkbox or the create-account button; it comes back at the top of the page. Two thresholds
  // (hide past 72pt, show again under 16pt) so it cannot flicker while the page settles.
  const [formScrolled, setFormScrolled] = useState(false);
  useEffect(() => {
    setFormScrolled(false); // a new page starts at the top
  }, [pageURL]);
  const onScrollY = useCallback((y) => {
    if (y > SOCIAL_HIDE_SCROLL_Y) setFormScrolled(true);
    else if (y < SOCIAL_SHOW_SCROLL_Y) setFormScrolled(false);
  }, []);
  const showSocial =
    Platform.OS !== "web" && /\/account\/(signin|signup)(?![\w-])/.test(pageURL ?? `/account/${mode}`);

  // Close the modal and leave the auth screens when authentication succeeds. The navigation lives HERE, in the
  // component that stays mounted: on Android, React Native's Modal drops its children the moment `visible` turns
  // false (iOS keeps them until the dismiss animation ends), so an effect inside AuthWebView never ran there and
  // the app sat on Welcome with a live session (F-09).
  useEffect(() => {
    if (auth && isOpen) {
      formTelemetry.complete();
      trackFunnel("activation", "auth_done", { once: true });
      close();
      if (Platform.OS !== "web") router.replace("/auth/expo-web-success");
    }
  }, [auth, isOpen, close, formTelemetry]);

  if (!proxyURL && !baseURL) {
    return null;
  }

  return (
    <SheetModal visible={isOpen && !auth} transparent={true} animationType="slide" onRequestClose={close}>
      <View
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: "100%",
          width: "100%",
          backgroundColor: "#fff",
          padding: 0,
        }}
      >
        <AuthWebView
          mode={mode}
          proxyURL={proxyURL}
          baseURL={baseURL}
          onPageChange={setPageURL}
          onScrollY={showSocial ? onScrollY : undefined}
        />
        {showSocial ? <AuthSocialPanel hidden={formScrolled} /> : null}
        {/* Back out of the auth WebView to Welcome (the modal's onRequestClose is Android-only). */}
        <Pressable
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={translate("common.back", "Back")}
          hitSlop={12}
          style={{
            position: "absolute",
            top: Platform.OS === "ios" ? 54 : 16,
            left: 12,
            padding: 8,
            borderRadius: 20,
            backgroundColor: "rgba(255,255,255,0.9)",
          }}
        >
          <ArrowLeft size={22} color={COLORS.warmBrown} />
        </Pressable>
      </View>
    </SheetModal>
  );
};

export default useAuthModal;
