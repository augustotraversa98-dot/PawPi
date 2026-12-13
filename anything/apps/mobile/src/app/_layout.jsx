import { useAuth } from "@/utils/auth/useAuth";
import { Stack, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/utils/queryClient";
import { startReminderNotificationSync } from "@/utils/reminderNotificationSync";
import { startTelehealthReminderSync } from "@/utils/telehealthReminderSync";
import { initNotifications } from "@/utils/notifications";
import { registerPushTokenAsync } from "@/utils/registerPushToken";
import { registerReminderBellCapture } from "@/utils/reminderBell";
import {
  registerNotificationTapRouting,
  registerSharingNotificationRefresh,
} from "@/utils/notificationDeepLink";
import { recordAppOpenHour } from "@/utils/notificationPreferences";
import { AuthModal } from "@/utils/auth/useAuthModal";
import { wireQueryConnectivity } from "@/utils/connectivity";
import { startOfflineOutbox } from "@/utils/offlineOutbox";
import { OfflineBanner } from "@/components/OfflineBanner";
import { AccessLostNotice } from "@/components/Pets/AccessLostNotice";
import { EmailVerificationSheet } from "@/components/EmailVerificationSheet";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import "@/i18n"; // i18n init side-effect (ticket 2.29)
import { initLocaleFromStorage } from "@/i18n/localePreference";
import { markBootStep } from "../../__create/boot-trace";
import { recordRoute } from "@/utils/navTrail";
import { useTelemetryLifecycle } from "@/telemetry/TelemetryProvider";
import { useNudgeCleanup } from "@/hooks/useNudgeCleanup";
import { forceLightAppearance } from "@/utils/tabBarGlass";

SplashScreen.preventAutoHideAsync();
// PawPi is a light, cream app with no dark theme: pin the native chrome (the iOS glass tab bar,
// keyboard, alerts; Android dialogs, pickers, status-bar icons) to light in dark mode.
forceLightAppearance();
markBootStep("layout:module-evaluated");
// Tell React-Query about offline + background BEFORE any query mounts (A-06 / A-16).
wireQueryConnectivity();
// Health saves made offline are kept on the phone and sent once it is back online (utils/offlineOutbox).
startOfflineOutbox();

export default function RootLayout() {
  const { initiate, isReady, isAuthenticated, auth } = useAuth();
  // Identity of the signed-in user (null when signed out). A direct switch to another account
  // changes this without `isAuthenticated` ever flipping false, so effects that must run once
  // PER USER (push-token registration) key on it.
  const authUserId = auth?.user?.id ?? null;
  markBootStep("layout:render");

  // Anonymous, allowlisted usage telemetry (docs/privacy/telemetry.md). A hook (not a child
  // component) so it is mounted exactly once for the life of the app, even across the
  // `!isReady` early return. Never throws; opt-out lives in Settings.
  useTelemetryLifecycle();

  // Keep the daily "come back" nudge single: at every start and return to the app, on any screen, signed in or not.
  useNudgeCleanup();

  // Screen breadcrumb for client diagnostics (memory only; see utils/navTrail).
  const pathname = usePathname();
  useEffect(() => {
    recordRoute(pathname);
  }, [pathname]);

  useEffect(() => {
    markBootStep("layout:initiate-effect");
    initiate();
  }, [initiate]);

  // Ask for notification permission + set up the Android channel ONCE at startup,
  // independent of the reminder loop (which now schedules silently).
  useEffect(() => {
    initNotifications();
    // E5: learn the owner's usual open hour so the streak-save nudge sends at their time.
    recordAppOpenHour(new Date().getHours());
  }, []);

  // BN2: once the user is authenticated, register this device's Expo push token so
  // the backend can ring the phone (reuses the permission asked at startup — no cold
  // prompt). No-ops on simulators / when permission was declined; never throws.
  useEffect(() => {
    if (isAuthenticated) {
      registerPushTokenAsync();
    }
  }, [isAuthenticated, authUserId]);

  // Route OS notification taps (local reminders + BN2 server pushes) to a real screen —
  // a tap while running navigates at once; the tap that LAUNCHED the app is parked until
  // the EntryPoint has made its own routing decision (AUDIT_2026-09 A-08).
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    return registerNotificationTapRouting();
  }, [isAuthenticated]);

  // Reminder pushes are listed in the bell: the ones shown from now on and those still in the notification centre.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    return registerReminderBellCapture();
  }, [isAuthenticated]);

  // A sharing notification that arrives while the app is open refreshes who can see what.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    return registerSharingNotificationRefresh(queryClient);
  }, [isAuthenticated]);

  // Apply the saved language override (ticket 2.29) — defaults to the phone's language.
  // Hold the first render until it is applied: the iOS native tab bar doesn't re-lay out its items when a title changes
  // after mount (labels drop and clip, "Tiendas" truncates, a ghost of the old title stays under the selected tab).
  const [localeReady, setLocaleReady] = useState(false);
  useEffect(() => {
    // Capped, so a stuck storage read can never keep the splash up (the language then simply applies late).
    let done = false;
    const ready = () => {
      if (!done) {
        done = true;
        setLocaleReady(true);
      }
    };
    const cap = setTimeout(ready, 1500);
    Promise.resolve(initLocaleFromStorage()).finally(() => {
      clearTimeout(cap);
      ready();
    });
    return () => clearTimeout(cap);
  }, []);

  // Start reminder notification sync
  useEffect(() => {
    const cleanup = startReminderNotificationSync();
    return cleanup;
  }, []);

  // Schedule/cancel local "video consult starts in 5 minutes" reminders for upcoming
  // telehealth bookings, independent of which screen the owner is on.
  // Only once the session is ready AND signed in: before that it fired GET /api/me/bookings
  // at +1.5 s regardless — a guaranteed 401 for a signed-out user, and a request racing the
  // auth hydration for a signed-in one. Signing out stops the polling; signing in starts it.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    return startTelehealthReminderSync();
  }, [isAuthenticated]);

  // Social data (notifications, DMs, discover) is fetched live from the API
  // (tickets 2.25–2.27) — no mock seeding at startup.

  useEffect(() => {
    if (isReady && localeReady) {
      markBootStep("layout:splash-hide");
      SplashScreen.hideAsync();
    }
  }, [isReady, localeReady]);

  if (!isReady || !localeReady) {
    return null;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ErrorBoundary>
          <Stack screenOptions={{ headerShown: false }} initialRouteName="index">
            <Stack.Screen name="index" />
            <Stack.Screen name="welcome" />
            <Stack.Screen name="auth" />
            <Stack.Screen name="onboarding-photo" />
            <Stack.Screen name="onboarding-photo-preview" />
            <Stack.Screen name="vet-business-access" />
            <Stack.Screen name="onboarding" />
            <Stack.Screen name="pet-profile" />
            {/* Quick add (Smart Entry): reached from Health and the pet profile only while the server says it is on. */}
            <Stack.Screen name="quick-add" />
            {/* Care (Learn | Hire): the centre tab until Voice took its place; now opened from the Profile menu.
                Same /training URL as when it was a tab, so old links still land here. */}
            <Stack.Screen name="training" />
            <Stack.Screen name="follows" />
            {/* Emergency Card (ticket 2.51) — owner-facing; the public tag/vet pages are web. */}
            <Stack.Screen name="emergency-card" />
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            {/* Business mode (business daily moments) — a provider/business account posts moments
                and glances here; management stays on the web extranet. */}
            <Stack.Screen name="business" options={{ headerShown: false }} />
            {/* Shared service screens — a root-level stack OVER the tabs, so opening a
                service from any tab never buries the More tab root (ticket 2.19). */}
            <Stack.Screen name="service" options={{ headerShown: false }} />
            {/* Notifications is a CARD, not a modal. Tapping an item pushes onward (weekly digest,
                health, walker walks, welcome-back, ...); as a modal that piled a second layer
                on top of the sheet with no clear way back. As a card the destination sits on
                the same back stack: back returns to Notifications, back again to the tab you
                came from. Rule: a screen you navigate ONWARD from is never a modal
                (guarded by navigation-layers.test.js). */}
            <Stack.Screen name="notifications" />
            {/* Search & Discover is a CARD PUSH, not a modal (PP1). It is a hub you
                navigate ONWARD from — a tapped result pushes /pet-profile, whose photo
                opens a full-screen viewer. As a modal it stacked card-on-modal-on-modal
                with no back button ("layers on layers"); as a card the whole chain lives
                on one back stack. Keep it a card. */}
            <Stack.Screen name="search" />
            {/* Messages pushes onward to /chat, so it is a card too (see notifications). */}
            <Stack.Screen name="messages" />
            <Stack.Screen name="chat" />
            {/* Owner ↔ provider messaging (ticket 2.5) — distinct from the social-pet
                messages/chat screens above. */}
            <Stack.Screen name="provider-messages" />
            <Stack.Screen name="provider-chat" />
            {/* Live walk watch + report (ticket 2.7, owner). */}
            <Stack.Screen name="walk-live" />
            {/* Walker workspace — start/track/finish booked walks (ticket 2.7). */}
            <Stack.Screen name="walker-walks" />
            {/* Sitter workspace — log per-visit updates for booked sitting jobs (ticket 2.9). */}
            <Stack.Screen name="sitter-visits" />
            {/* Adoption applications review (business hub, A2) — pushed from Today's glance row. */}
            <Stack.Screen name="business-adoption" />
          </Stack>
        </ErrorBoundary>
        <AuthModal />
        <OfflineBanner />
        <AccessLostNotice />
        <EmailVerificationSheet />
      </GestureHandlerRootView>
    </QueryClientProvider>
  );
}
