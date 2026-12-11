import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, Modal, ActivityIndicator, Animated, Linking } from "react-native";
import { useRouter } from "expo-router";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ChevronRight, ClipboardList, BellRing, Stethoscope, Search } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useReducedMotion } from "@/hooks/useAccessibilityPrefs";
import { FirstFocusGate } from "@/components/FirstFocusGate";
import { PawMark } from "@/components/ui/PawMark";
import VoiceConsentScreen from "@/components/SmartEntry/VoiceConsentScreen";
import QuickAddEntries from "@/components/SmartEntry/QuickAddEntries";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { useSmartEntryInfo } from "@/hooks/useSmartEntryStatus";
import { useVoiceInput, MAX_RECORDING_MS } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import { useAuthStore } from "@/utils/auth/store";
import { useIsOnline } from "@/utils/connectivity";
import { canDoOnPet } from "@/utils/petPermissions";
import { MAX_TEXT_LENGTH } from "@/utils/smartEntry/api";
import { grantVoiceConsent, hasVoiceConsent } from "@/utils/smartEntry/voiceConsent";
import { readVoiceMode, saveVoiceMode } from "@/utils/smartEntry/voiceMode";
import { routeSpoken, searchRoute } from "@/utils/voiceRoute";
import { trackFunnel } from "@/telemetry/track";

// The VOICE tab (centre of the bar since 2026-12-10, where "Care" used to be; Care is now in the Profile menu).
//
// One big button: tap, say it, tap again. utils/voiceRoute decides where the words go, offline (no AI call, no cost):
//   • a SEARCH ("vets near me", "grooming on Saturday", "turnos disponibles mañana", "dog food in stock") opens the full
//     Services search (/service/discover?q=…&all=1), which runs the same words: free slots, open now, near me, products in stock.
//   • anything else opens Quick add (/quick-add?text=…), where the owner checks the words and taps Review; the server then
//     PROPOSES records and reminders and nothing is saved until they confirm. If Claude reads a search there, Review offers it.
// The text is never sent to the AI on its own: the voice consent says that happens when the owner taps Review.
// Searching needs no pet; logging does (the screen says so, and a log take without one stays here with that line).
//
// Below the button, a short overview of what voice can do and its limits (seconds per take from the server's status, and
// the daily number of recorded takes when the server says it). A future paid plan only changes those numbers and the
// "busy" message; the screen is built so a limit can be shown here without another redesign.
//
// The same voice pipeline as Quick add and the Stores search: recorded and sent to PawPi's server when it can transcribe
// (status.voice), the phone's own dictation otherwise. Same consent, asked once. Leaving the tab drops a take in progress.

const MIC_SIZE = 132;
// Clear space: the mark plus 1X on each side (1.5w x 1.447w) has a diagonal of 2.08w, so w = 60 fits a 132 circle.
const PAW_SIZE = 60;

function useVoiceTab() {
  const { i18n } = useTranslation();
  const router = useRouter();
  const isFocused = useIsFocused();
  const info = useSmartEntryInfo();
  const online = useIsOnline();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const { data: pet, isLoading: petLoading } = useCurrentPet();
  const { data: allPets } = usePetProfile();

  const allowed = !!pet && canDoOnPet(pet, "smartEntry");
  // Why a LOG can't be added (search still works), or null.
  const logBlocked = petLoading && !pet ? null : !pet ? "noPet" : !allowed ? "notAllowed" : null;
  const [stayed, setStayed] = useState(null); // a log take that could not open Quick add: why
  // "Solo hablar" (default) or "Ver el formulario": see utils/smartEntry/voiceMode.
  const [voiceMode, setVoiceMode] = useState("talk");
  const chose = useRef(false); // a tap on the toggle wins over the stored choice still being read
  useEffect(() => {
    let alive = true;
    readVoiceMode(userId).then((mode) => alive && !chose.current && setVoiceMode(mode));
    return () => {
      alive = false;
    };
  }, [userId]);
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const chooseVoiceMode = (mode) => {
    chose.current = true;
    setVoiceMode(mode);
    saveVoiceMode(userId, mode);
  };
  // The pets' names help the provider hear "Mango" as a name (keyterms), as in Quick add.
  const petNames = useMemo(() => {
    if (!allowed) return [];
    const others = (Array.isArray(allPets) ? allPets : []).filter((p) => p?.id !== pet.id && canDoOnPet(p, "smartEntry"));
    return [pet, ...others].map((p) => p?.name).filter(Boolean).slice(0, 10);
  }, [allowed, pet, allPets]);

  const heard = useRef("");
  // Live voice: the words as they come in, shown under the status line while the person talks.
  const [liveText, setLiveText] = useState("");
  const onText = useCallback((text) => {
    heard.current = text;
    setLiveText(text);
  }, []);
  const dictation = useVoiceInput({ onText, maxLength: MAX_TEXT_LENGTH });
  const recorded = useRecordedVoiceInput({
    onText,
    maxLength: MAX_TEXT_LENGTH,
    maxSeconds: info.maxSeconds,
    keyterms: petNames,
    live: info.live,
    petId: pet?.id,
  });
  const voice = info.voice ? recorded : dictation;
  const mode = voice.mode === "recorded" ? "recorded" : "dictation";
  const language = String(i18n?.language || "es").slice(0, 2) === "en" ? "en" : "es";

  const petNamesRef = useRef(petNames);
  petNamesRef.current = petNames;
  const logBlockedRef = useRef(logBlocked);
  logBlockedRef.current = logBlocked;

  // Leaving the tab mid-take drops it: nothing is sent and nothing opens later on another tab.
  const focused = useRef(isFocused);
  focused.current = isFocused;
  const cancel = voice.cancel;
  useEffect(() => {
    if (!isFocused) {
      heard.current = "";
      cancel();
    }
  }, [isFocused, cancel]);

  // A take that ends with words opens the search or Quick add with them.
  const wasActive = useRef(false);
  useEffect(() => {
    if (voice.active) {
      wasActive.current = true;
      return;
    }
    if (!wasActive.current) return;
    wasActive.current = false;
    setLiveText("");
    const said = heard.current.trim();
    heard.current = "";
    if (!said || !focused.current) return;
    trackFunnel("voice", "voice_take");
    const route = routeSpoken(said, { petNames: petNamesRef.current });
    if (route.to === "search") {
      trackFunnel("voice", "voice_search");
      router.push(searchRoute(said));
      return;
    }
    if (logBlockedRef.current) {
      setStayed(logBlockedRef.current);
      return;
    }
    trackFunnel("voice", "voice_log");
    router.push({ pathname: "/quick-add", params: { text: said, ...(voiceModeRef.current === "talk" ? { talk: "1" } : {}) } });
  }, [voice.active, router]);

  const loading = !info.known;
  // Why the button can't start a take, or null. No pet (or a view-only pet) does not block: voice can still search.
  const blocked = loading ? "loading" : !info.enabled ? "disabled" : !online ? "offline" : null;

  const [asking, setAsking] = useState(false);
  const checking = useRef(false);
  const record = () => {
    heard.current = "";
    setStayed(null);
    voice.start({ base: "", language });
  };
  const onMic = async () => {
    if (voice.active) {
      voice.stop();
      return;
    }
    if (blocked) return;
    // No voice on this phone (no speech module, server cannot transcribe): the same sentence can be typed.
    if (!voice.available) {
      router.push("/quick-add");
      return;
    }
    if (checking.current) return;
    checking.current = true;
    voice.clearProblem();
    try {
      if (await hasVoiceConsent(userId, mode)) record();
      else setAsking(true);
    } catch {
      setAsking(true);
    } finally {
      checking.current = false;
    }
  };
  const allow = async () => {
    setAsking(false);
    try {
      await grantVoiceConsent(userId, mode);
    } catch {
      // not remembered this time; they just agreed, so the take still starts
    }
    record();
  };

  // Seconds in one take: the server's cap when it records, the phone's dictation cap otherwise.
  const seconds = info.voice ? info.maxSeconds : Math.round(MAX_RECORDING_MS / 1000);
  const dailyTakes = info.voice && info.dailyTakes ? info.dailyTakes : null;

  return {
    voice,
    mode,
    provider: info.voiceProvider,
    blocked,
    logBlocked,
    stayed,
    petName: pet?.name || "",
    seconds,
    dailyTakes,
    asking,
    voiceMode,
    chooseVoiceMode,
    onMic,
    allow,
    notNow: () => setAsking(false),
    // Cancelar: stop and throw the take away. Nothing opens; a recording not yet sent is never sent, and one already
    // being turned into text is ignored when it comes back (the hook's cancelled flag).
    cancelTake: () => {
      heard.current = "";
      setLiveText("");
      cancel();
    },
    liveText,
    typeInstead: () => router.push("/quick-add"),
    openSearch: () => router.push({ pathname: "/service/discover", params: { all: "1" } }),
  };
}

function MicButton({ tab }) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const { voice, blocked } = tab;
  const busy = voice.status === "starting" || voice.status === "transcribing";
  const disabled = (!!blocked && !voice.active) || busy;

  // A soft ring breathes while listening (still under Reduce Motion: the icon and the words change too).
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!voice.listening || reduceMotion) {
      pulse.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [voice.listening, reduceMotion, pulse]);
  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });

  return (
    <View style={{ alignItems: "center", justifyContent: "center", height: MIC_SIZE + 40 }}>
      {voice.active && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: MIC_SIZE + 32,
            height: MIC_SIZE + 32,
            borderRadius: (MIC_SIZE + 32) / 2,
            backgroundColor: COLORS.peach,
            transform: [{ scale: ringScale }],
          }}
        />
      )}
      <TouchableOpacity
        testID="voice-tab-mic"
        onPress={tab.onMic}
        disabled={disabled}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={voice.active ? t("voiceHome.stopLabel") : t("voiceHome.startLabel")}
        accessibilityState={{ disabled, busy }}
        style={{
          width: MIC_SIZE,
          height: MIC_SIZE,
          borderRadius: MIC_SIZE / 2,
          backgroundColor: COLORS.coral,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled && !busy ? 0.45 : 1,
        }}
      >
        {busy ? (
          <ActivityIndicator testID="voice-tab-busy" size="large" color={COLORS.cream} />
        ) : (
          // The PawPi paw, cream on coral (an approved pairing), not a microphone. 60 wide in a 132 circle keeps the
          // brand's clear space (1X = 25% of the mark width) inside the circle. While listening the peach ring breathes
          // and the words below say "tap again when you're done".
          <View testID="voice-tab-paw">
            <PawMark size={PAW_SIZE} color={COLORS.cream} accessibilityLabel="" />
          </View>
        )}
      </TouchableOpacity>
    </View>
  );
}

function StatusLine({ tab }) {
  const { t } = useTranslation();
  const { voice, blocked } = tab;
  let line;
  let testID = "voice-tab-status";
  if (voice.status === "transcribing") line = t("voiceHome.transcribing");
  else if (voice.status === "starting") line = t("voiceHome.starting");
  else if (voice.listening)
    line =
      typeof voice.secondsLeft === "number"
        ? t("voiceHome.listeningLeft", { count: voice.secondsLeft })
        : t("voiceHome.listening");
  else if (voice.problem) {
    line = t(`smartEntry.voice.${voice.problem}`);
    testID = `voice-tab-problem-${voice.problem}`;
  } else if (tab.stayed) {
    line = t(`voiceHome.${tab.stayed}`);
    testID = `voice-tab-stayed-${tab.stayed}`;
  } else if (blocked && blocked !== "loading") {
    line = blocked === "disabled" ? t("smartEntry.problem.disabled") : t(`voiceHome.${blocked}`);
    testID = `voice-tab-blocked-${blocked}`;
  } else line = t("voiceHome.tapToTalk");

  const settings = voice.problem === "permission" || voice.problem === "unavailable";
  return (
    <View style={{ alignItems: "center", gap: SPACING.xs, minHeight: 44 }}>
      <Text
        testID={testID}
        accessibilityLiveRegion="polite"
        style={[TYPE.headline, { color: COLORS.warmBrown, textAlign: "center" }]}
      >
        {line}
      </Text>
      {voice.active && tab.liveText ? (
        <Text
          testID="voice-tab-live-text"
          numberOfLines={4}
          style={[TYPE.body, { color: COLORS.mutedBrown, textAlign: "center", paddingHorizontal: SPACING.lg }]}
        >
          {tab.liveText}
        </Text>
      ) : null}
      {settings && (
        <TouchableOpacity
          testID="voice-tab-open-settings"
          accessibilityRole="link"
          onPress={() => {
            try {
              Linking.openSettings()?.catch?.(() => {});
            } catch {
              // no settings screen to open
            }
          }}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800", textDecorationLine: "underline" }]}>
            {t("smartEntry.voice.openSettings")}
          </Text>
        </TouchableOpacity>
      )}
      {/* No pet / view-only pet: voice still searches; say that logging needs a pet (once, not over another line). */}
      {!!tab.logBlocked && !tab.stayed && !voice.active && !blocked && (
        <Text testID={`voice-tab-lognote-${tab.logBlocked}`} style={[TYPE.callout, { color: COLORS.mutedBrown, textAlign: "center" }]}>
          {t(`voiceHome.${tab.logBlocked}`)}
        </Text>
      )}
    </View>
  );
}

// "Solo hablar" / "Ver el formulario": what happens after a take that logs something.
function VoiceModeToggle({ tab }) {
  const { t } = useTranslation();
  return (
    <View style={{ gap: SPACING.xs, alignItems: "center" }}>
      <View
        testID="voice-tab-mode"
        accessibilityRole="radiogroup"
        style={{ flexDirection: "row", alignSelf: "center", borderRadius: RADIUS.chip, borderWidth: 1.5, borderColor: MATERIALS.hairline, backgroundColor: MATERIALS.surface, padding: 3 }}
      >
        {["talk", "form"].map((mode) => {
          const selected = tab.voiceMode === mode;
          return (
            <TouchableOpacity
              key={mode}
              testID={`voice-tab-mode-${mode}`}
              onPress={() => tab.chooseVoiceMode(mode)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={{ minHeight: 40, justifyContent: "center", paddingHorizontal: SPACING.lg, borderRadius: RADIUS.chip, backgroundColor: selected ? COLORS.coral : "transparent" }}
            >
              <Text style={[TYPE.subhead, { color: selected ? "#FFF" : COLORS.warmBrown, fontWeight: "800" }]}>{t(`voiceHome.mode.${mode}`)}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t(`voiceHome.mode.${tab.voiceMode}Hint`)}</Text>
    </View>
  );
}

const card = {
  backgroundColor: MATERIALS.surface,
  borderRadius: RADIUS.card,
  borderWidth: 1,
  borderColor: MATERIALS.hairline,
  padding: SPACING.lg,
};

function CanRow({ icon: Icon, title, body, last }) {
  return (
    <View
      style={{
        flexDirection: "row",
        gap: SPACING.md,
        paddingVertical: SPACING.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: MATERIALS.hairline,
      }}
    >
      <Icon size={20} color={COLORS.coral} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{title}</Text>
        <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>{body}</Text>
      </View>
    </View>
  );
}

function VoiceTabContent() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const tab = useVoiceTab();
  const name = tab.petName || t("voiceHome.yourPet");

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <ScrollView
        testID="voice-tab"
        // Scroll behind the translucent iOS tab bar; the native tab controller insets the last row.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: insets.top + SPACING.xl,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.xxxl,
          gap: SPACING.lg,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ alignItems: "center", gap: SPACING.xs }}>
          <Text accessibilityRole="header" style={[TYPE.title, { color: COLORS.warmBrown, textAlign: "center" }]}>
            {t("voiceHome.title")}
          </Text>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("voiceHome.subtitle")}</Text>
        </View>

        <MicButton tab={tab} />
        <StatusLine tab={tab} />
        {tab.voice.active && (
          <TouchableOpacity
            testID="voice-tab-cancel"
            onPress={tab.cancelTake}
            accessibilityRole="button"
            accessibilityLabel={t("voiceHome.cancelLabel")}
            hitSlop={{ top: 8, bottom: 8, left: 16, right: 16 }}
            style={{
              alignSelf: "center",
              minHeight: 44,
              paddingHorizontal: SPACING.xl,
              justifyContent: "center",
              borderRadius: RADIUS.chip,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
              backgroundColor: MATERIALS.surface,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t("voiceHome.cancel")}</Text>
          </TouchableOpacity>
        )}

        {!tab.voice.active && <VoiceModeToggle tab={tab} />}

        {/* What was said and not saved yet (drafts), and what was saved (history). */}
        <QuickAddEntries />

        <View testID="voice-tab-can" style={card}>
          <Text style={[TYPE.overline, { color: COLORS.mutedBrown }]}>{t("voiceHome.canTitle").toUpperCase()}</Text>
          <CanRow icon={ClipboardList} title={t("voiceHome.logTitle")} body={t("voiceHome.logExample", { name })} />
          <CanRow icon={BellRing} title={t("voiceHome.remindTitle")} body={t("voiceHome.remindExample", { name })} />
          <CanRow icon={Stethoscope} title={t("voiceHome.vetTitle")} body={t("voiceHome.vetExample", { name })} />
          <TouchableOpacity
            testID="voice-tab-find"
            onPress={tab.openSearch}
            accessibilityRole="button"
            accessibilityLabel={t("voiceHome.findLabel")}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md, paddingTop: SPACING.md, minHeight: 44 }}
          >
            <Search size={20} color={COLORS.coral} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t("voiceHome.findTitle")}</Text>
              <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>{t("voiceHome.findBody")}</Text>
            </View>
            <ChevronRight size={20} color={COLORS.mutedBrown} />
          </TouchableOpacity>
        </View>

        <View testID="voice-tab-limits" style={[card, { gap: SPACING.xs }]}>
          <Text style={[TYPE.overline, { color: COLORS.mutedBrown, marginBottom: SPACING.xs }]}>
            {t("voiceHome.limitsTitle").toUpperCase()}
          </Text>
          <Text testID="voice-tab-limit-seconds" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
            {`• ${t("voiceHome.limitSeconds", { count: tab.seconds })}`}
          </Text>
          {tab.dailyTakes ? (
            <Text testID="voice-tab-limit-daily" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
              {`• ${t("voiceHome.limitDaily", { count: tab.dailyTakes })}`}
            </Text>
          ) : null}
          <Text style={[TYPE.callout, { color: COLORS.warmBrown }]}>{`• ${t("voiceHome.limitReview")}`}</Text>
          <Text style={[TYPE.callout, { color: COLORS.warmBrown }]}>{`• ${t("voiceHome.limitInternet")}`}</Text>
        </View>

        {!tab.blocked && (
          <TouchableOpacity
            testID="voice-tab-type"
            onPress={tab.typeInstead}
            accessibilityRole="link"
            style={{ alignItems: "center", minHeight: 44, justifyContent: "center" }}
          >
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800", textDecorationLine: "underline" }]}>
              {t("voiceHome.typeInstead")}
            </Text>
          </TouchableOpacity>
        )}
        <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("smartEntry.disclaimer")}</Text>
      </ScrollView>

      <Modal visible={tab.asking} animationType="slide" presentationStyle="pageSheet" onRequestClose={tab.notNow}>
        {tab.asking && <VoiceConsentScreen mode={tab.mode} provider={tab.provider} onAllow={tab.allow} onNotNow={tab.notNow} />}
      </Modal>
    </View>
  );
}

// Mounted only once the tab has been opened, like the other tabs (hooks/useHasBeenFocused): no microphone hooks and no
// reads at app launch.
export default function VoiceTab() {
  return (
    <FirstFocusGate backgroundColor={COLORS.cream}>
      <VoiceTabContent />
    </FirstFocusGate>
  );
}

// Route-level crash fallback: "Try again" / "Go home" for this tab instead of the whole-app root boundary.
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
