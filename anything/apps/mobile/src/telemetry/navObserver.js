// Navigation observer: turns pathname changes into screen_view / perf_screen_ready / nav_unexpected_redirect, plus
// screen_time (how long the previous screen was open) and screen_flow (previous -> next) for the Product tab.
// PURE (emit, clock and expectation source are injected; no react-native / expo-router import).
//
// nav_unexpected_redirect fires when the app LANDS on onboarding* or welcome* coming from a screen that is not
// part of the pre-auth flow, unless the navigation was marked expected (sign-out, delete account) -- i.e. the
// "Services -> onboarding" class of bug. The very first screen of a launch and the EntryPoint ("/") decision are
// never reported. Reasons are registry NAV_REDIRECT_REASONS.

import { routeTemplate } from './routeTemplate';
import { msBucket, durationSecondsBucket } from './bucket';

export const GUARD_TARGETS = ['/onboarding', '/onboarding-photo', '/onboarding-photo-preview', '/welcome', '/welcome-back'];
// Screens from which landing on onboarding/welcome is the normal flow (never reported).
export const EXPECTED_FROM = [
  '/',
  '/app/auth-callback',
  '/auth/expo-web-success',
  '/vet-business-access',
  ...GUARD_TARGETS,
];

export function createNavObserver({ emit, now = () => Date.now(), takeExpectation = () => ({ expected: false, reason: null }), onScreen = () => {} }) {
  let current = null;
  let pendingReady = null; // { screen, startedAt }
  let enteredAt = null; // when the current screen was shown (null while the app is in the background)

  // Time on the screen being left, if it was open in the foreground. Never throws.
  const emitScreenTime = () => {
    if (current === null || enteredAt === null) return;
    const bucket = durationSecondsBucket((now() - enteredAt) / 1000);
    enteredAt = null;
    if (bucket) emit('screen_time', { screen: current, duration_s_bucket: bucket });
  };

  return {
    /** Call with every pathname change (and once with the initial pathname). Never throws. */
    onPathname(pathname) {
      try {
        const to = routeTemplate(pathname);
        if (to === current) return;
        const from = current;
        emitScreenTime();
        current = to;
        enteredAt = now();
        onScreen(to);
        emit('screen_view', { screen: to });
        if (from !== null) emit('screen_flow', { from, to });
        pendingReady = { screen: to, startedAt: now() };

        if (from !== null && GUARD_TARGETS.includes(to) && !EXPECTED_FROM.includes(from)) {
          const { expected, reason } = takeExpectation();
          if (reason) {
            emit('nav_unexpected_redirect', { from, to, reason });
          } else if (!expected) {
            const auto = to.startsWith('/welcome') ? 'welcome_guard' : 'onboarding_guard';
            emit('nav_unexpected_redirect', { from, to, reason: auto });
          }
        }
      } catch {
        // telemetry must never throw
      }
    },

    /** Call once the screen settled (after interactions). Emits perf_screen_ready for the latest screen. */
    ready() {
      try {
        if (!pendingReady) return;
        const { screen, startedAt } = pendingReady;
        pendingReady = null;
        const bucket = msBucket(now() - startedAt);
        if (bucket) emit('perf_screen_ready', { screen, ms_bucket: bucket });
      } catch {
        // ignore
      }
    },

    /** The app went to the background: send the time on the open screen (call BEFORE session_end). Never throws. */
    pause() {
      try {
        emitScreenTime();
      } catch {
        // ignore
      }
    },

    /** The app is active again: the open screen starts counting again. Never throws. */
    resume() {
      try {
        if (current !== null && enteredAt === null) enteredAt = now();
      } catch {
        // ignore
      }
    },

    currentScreen: () => current,
  };
}
