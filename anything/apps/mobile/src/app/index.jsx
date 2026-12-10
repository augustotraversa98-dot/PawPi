import { useCallback, useEffect, useRef, useState } from "react";
import { View, ActivityIndicator, Text, Pressable, Alert } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAuth } from "@/utils/auth/useAuth";
import { determinePetsRoute } from "@/utils/auth/determinePetsRoute";
import { isUsableToken, startOver } from "@/utils/auth/recovery";
import { isSessionDead, reportLaunchToken, trackAuthDiag } from "@/utils/auth/sessionHealth";
import { expireSession } from "@/utils/auth/sessionExpiry";
import { closeLaunchGate } from "@/utils/auth/sessionLaunchGate";
import { markBootStep, markBootComplete } from "../../__create/boot-trace";
import { markNavigationReady } from "@/utils/notificationDeepLink";
import { queryClient } from "@/utils/queryClient";
import {
  PETS_QUERY_KEY,
  MY_PROVIDERS_QUERY_KEY,
  fetchPets,
  fetchMyProviders,
} from "@/utils/launchQueries";
import { reportStartup } from "@/telemetry/startup";
import { PawMark } from "@/components/ui";
import { COLORS } from "@/constants/theme";

// The key the EntryPoint routes a session under. It is the JWT, except that a rolling token refresh (same
// signed-in user, new JWT) keeps the key it already had: a refresh is not a new session and must not re-run
// the launch gate. Another account, a logout, or a fresh sign-in changes it as before. (Render-time ref update
// is idempotent: the same inputs always give the same key.)
function useSessionKey(auth) {
  const ref = useRef({ key: null, userId: null });
  const jwt = auth?.jwt ?? null;
  const userId = auth?.user?.id ?? null;
  const current = ref.current;
  if (jwt === null) {
    ref.current = { key: null, userId: null };
  } else if (current.key === null) {
    ref.current = { key: jwt, userId };
  } else if (current.key !== jwt) {
    const sameUser = userId !== null && current.userId !== null && userId === current.userId;
    ref.current = { key: sameUser ? current.key : jwt, userId };
  } else if (current.userId === null && userId !== null) {
    ref.current = { key: current.key, userId };
  }
  return ref.current.key;
}

export default function EntryPoint() {
  markBootStep("entrypoint:render");
  const [loading, setLoading] = useState(true);
  const [destination, setDestination] = useState(null);
  const [error, setError] = useState(false);
  const { auth, isReady, setAuth } = useAuth();
  const router = useRouter();
  const { t } = useTranslation();

  // The session (JWT) a destination has already been issued for — `undefined` until the first
  // decision. EntryPoint is the app's one-shot launch/sign-in gate: once it has routed a session
  // it must not re-run, because a re-run that sees a different answer (e.g. a transient empty
  // pets list) would redirect a user who is already inside the app back to onboarding/welcome.
  // Keyed on the JWT, not the `auth` object: the store can hand us a new object for the same
  // session (re-hydration, a user-info refresh) and that is not a new session; nor is a rolling
  // token refresh (useSessionKey). A real change — logout (null), "Use a different account", a
  // fresh sign-in — changes the key and routes again.
  const routedForSession = useRef(undefined);
  const sessionKey = useSessionKey(auth);

  const determineRoute = useCallback(async ({ force = false } = {}) => {
    if (isReady && !force && routedForSession.current === sessionKey) {
      return;
    }

    setError(false);
    setLoading(true);

    // Wait for auth to be ready
    if (!isReady) {
      return;
    }

    // Anonymous diagnostics, once per launch: did the Keychain read find a stored session? (a
    // "found nothing" right after a successful sign-in is the signature of a token that never persisted)
    reportLaunchToken(!!auth);

    // Not authenticated → Welcome screen
    if (!auth) {
      console.log("[EntryPoint] No auth, redirecting to /welcome");
      markBootStep("entrypoint:no-auth-welcome");
      closeLaunchGate();
      routedForSession.current = sessionKey;
      setDestination("/welcome");
      setLoading(false);
      return;
    }
    // A stored token that is not even a well-formed Bearer value makes header construction
    // throw on every fetch (→ "couldn't reach" forever). It is dead — clear it, don't retry.
    if (!isUsableToken(auth.jwt)) {
      console.log("[EntryPoint] Stored token is malformed, clearing session");
      setAuth(null);
      closeLaunchGate();
      routedForSession.current = sessionKey;
      setDestination("/welcome");
      setLoading(false);
      return;
    }
    markBootStep("entrypoint:pets-fetch");

    // Authenticated → ask the server for pets. Resolve the routing from the
    // *outcome* of that call so an auth failure (401/403) and a transient
    // network failure aren't both mistaken for "no pets → onboarding".
    console.log("[EntryPoint] User authenticated, checking for pets");
    let outcome;
    // Bound the request so an unreachable/slow backend degrades to the retry
    // screen (networkError → action:'error') instead of leaving the EntryPoint
    // on "Loading..." forever. The SecureStore read in useAuth is already
    // timeout-guarded; this startup fetch was not.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    // The pets read goes through the shared React Query cache (key ["pets"], utils/launchQueries):
    // the tabs that mount right after this redirect find it fresh and do NOT fetch it again.
    // staleTime 0 + retry false keep the routing decision on a live read with no hidden retry.
    //
    // Role-aware entry: which providers this account is active STAFF of is only consulted on the
    // empty-pets branch (a business account must never be forced into pet onboarding), so it is
    // fetched ONLY there — an account that has pets never pays for it at launch. Best-effort: a
    // failed/slow providers read degrades to [] (not a business) and never blocks the pet flow.
    let providers = [];
    // Set only when the launch read proved the stored token dead (see below).
    let deadReason = null;
    // Pets this session already knows (cache is cleared on every identity change, so they are this
    // account's). Read BEFORE the fetch: an empty answer must not undo what we already know.
    const cachedPets = queryClient.getQueryData(PETS_QUERY_KEY);
    const knownPets = Array.isArray(cachedPets) && cachedPets.length > 0 ? cachedPets : undefined;
    try {
      const pets = await queryClient.fetchQuery({
        queryKey: PETS_QUERY_KEY,
        queryFn: () => fetchPets({ signal: controller.signal }),
        staleTime: 0,
        retry: false,
      });
      if (knownPets && (!pets || pets.length === 0)) {
        // fetchQuery just overwrote the cache with the empty answer; put back what we know so the
        // tabs (useCurrentPet) keep showing the owner's dog while the next refetch settles it.
        queryClient.setQueryData(PETS_QUERY_KEY, knownPets);
      }
      if ((!pets || pets.length === 0) && !knownPets) {
        providers = await queryClient
          .fetchQuery({
            queryKey: MY_PROVIDERS_QUERY_KEY,
            queryFn: () => fetchMyProviders({ signal: controller.signal }),
            staleTime: 0,
            retry: false,
          })
          .catch(() => []);
      }
      outcome = { ok: true, status: 200, pets, providers, knownPets };
    } catch (apiError) {
      if (typeof apiError?.status === "number") {
        // The server answered with a non-OK status (401/403 → login, 5xx → retry screen).
        outcome = { ok: false, status: apiError.status };
        if (apiError.status === 401 || apiError.status === 403) {
          // A 401/403 is NOT proof the token is dead (a business or proxy answer can look the same,
          // and signing out on it is the "logged out every time" bug). Only the server's
          // session_expired code, or one re-check against GET /api/session, clears the session;
          // anything else gets the retry screen, which keeps the user signed in. The code only counts when a
          // token was actually sent: a header-less 401 carries it too, and goes to the re-check (which sends the
          // stored token explicitly) instead of clearing the session on the server's say-so.
          if (apiError.status === 401 && apiError.bearerSent === false) {
            trackAuthDiag("launch_401_no_bearer");
          }
          const verdict = await isSessionDead({
            hasCode: apiError.sessionExpired === true,
            jwt: auth.jwt,
          });
          if (verdict.dead) {
            deadReason = apiError.status === 401 ? "launch_401" : "launch_403";
          } else {
            outcome = { networkError: true };
          }
        }
      } else {
        console.error("[EntryPoint] Pets fetch failed:", apiError);
        outcome = { networkError: true };
      }
    } finally {
      clearTimeout(timeoutId);
    }

    // Offline / server unreachable: an owner who already finished onboarding goes straight in (determinePetsRoute).
    if (outcome?.networkError || (outcome && outcome.ok === false && outcome.status !== 401 && outcome.status !== 403)) {
      const onboarded = await Promise.resolve()
        .then(() => AsyncStorage.getItem("has_completed_onboarding"))
        .catch(() => null);
      outcome = { ...outcome, onboarded: onboarded === "true" };
    }
    const result = determinePetsRoute(outcome);
    console.log("[EntryPoint] Pets outcome:", outcome, "→", result.action);

    if (result.clearSession) {
      // Confirmed-dead token: drop the stored JWT so the app stops reading Auth: true with a dead
      // token, then send the user to log in fresh (Welcome, once — no navigation from here, the
      // Redirect below is the only one). expireSession records WHY (anonymous), setAuth(null) after it
      // is idempotent and makes sure the session is gone even if the one-shot guard swallowed the call.
      expireSession({
        reason: deadReason ?? "launch_401",
        jwt: auth.jwt,
        navigate: false,
        markExpired: false, // unchanged launch behaviour: the cleanup still tries the push-token unregister
      });
      setAuth(null);
    }
    if (result.action === "home") {
      // Fire-and-forget: the redirect below must not wait on a disk write (perf audit 2026-10-23, F1.3).
      AsyncStorage.setItem("has_completed_onboarding", "true").catch(() => {});
    }
    if (result.action === "error") {
      // Network / non-auth failure: never onboarding (avoids duplicate pets
      // from a transient blip). Surface a retry instead.
      setError(true);
      setLoading(false);
      return;
    }

    // The launch decision is made: from here the fetch wrapper handles session expiry itself.
    closeLaunchGate();
    routedForSession.current = sessionKey;
    setDestination(result.destination);
    setLoading(false);
  }, [isReady, auth, sessionKey, setAuth]);

  useEffect(() => {
    determineRoute();
  }, [determineRoute]);

  // The retry screen is reached because the server could not be reached (or answered 5xx), never because the session
  // is dead — so leaving it must not silently sign the user out. Back and "Start over" both drop the session; ask
  // first and point at Try again, which keeps the user signed in.
  const confirmStartOver = useCallback(() => {
    Alert.alert(t("welcome.startOverConfirmTitle"), t("welcome.startOverConfirmBody"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("welcome.startOverConfirm"),
        style: "destructive",
        onPress: () => startOver({ setAuth, router }),
      },
    ]);
  }, [t, setAuth, router]);

  // Network / non-auth failure → retry state. Never silently onboarding.
  if (error) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: COLORS.cream,
          paddingHorizontal: 32,
        }}
      >
        {/* Back = start over (after a confirm): a post-login failure must never strand the user. */}
        <Pressable
          onPress={confirmStartOver}
          accessibilityRole="button"
          accessibilityLabel={t("welcome.back")}
          hitSlop={12}
          style={{ position: "absolute", top: 60, left: 20, padding: 8 }}
        >
          <ArrowLeft size={24} color={COLORS.warmBrown} />
        </Pressable>
        <PawMark size={72} color={COLORS.coral} style={{ marginBottom: 20 }} />
        <Text
          style={{
            fontSize: 16,
            fontWeight: "600",
            color: COLORS.mutedBrown,
            textAlign: "center",
            marginBottom: 24,
          }}
        >
          {t("welcome.couldntReach")}
        </Text>
        <Pressable
          onPress={() => determineRoute({ force: true })}
          accessibilityRole="button"
          style={{
            backgroundColor: COLORS.coral,
            paddingHorizontal: 32,
            paddingVertical: 12,
            borderRadius: 24,
          }}
        >
          <Text style={{ color: "#FFF", fontSize: 16, fontWeight: "700" }}>
            {t("welcome.tryAgain")}
          </Text>
        </Pressable>
        <Pressable
          onPress={confirmStartOver}
          accessibilityRole="button"
          style={{ marginTop: 16, paddingHorizontal: 32, paddingVertical: 12 }}
        >
          <Text style={{ color: COLORS.mutedBrown, fontSize: 16, fontWeight: "600" }}>
            {t("welcome.startOver")}
          </Text>
        </Pressable>
      </View>
    );
  }

  // Show loading screen while determining route
  if (!isReady || loading || !destination) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: COLORS.cream,
        }}
      >
        <PawMark size={72} color={COLORS.coral} style={{ marginBottom: 20 }} />
        <ActivityIndicator size="large" color={COLORS.coral} />
        <Text
          style={{
            marginTop: 16,
            fontSize: 16,
            fontWeight: "600",
            color: COLORS.mutedBrown,
          }}
        >
          {t("screensUi.index.loading")}
        </Text>
      </View>
    );
  }

  console.log("[EntryPoint] Redirecting to:", destination);
  markBootStep("entrypoint:redirect");
  markBootComplete();
  // Anonymous telemetry: perf_startup from the boot trace (once per launch; never throws).
  reportStartup();
  // The redirect is now in place; a notification tap that launched the app (parked by
  // registerNotificationTapRouting) can be delivered on top of it — not on top of sign-in or onboarding.
  setTimeout(() => markNavigationReady(destination), 0);
  return <Redirect href={destination} />;
}
