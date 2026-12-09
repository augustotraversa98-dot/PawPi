import React, { useRef, useState } from "react";
import { View, Text, TouchableOpacity, Modal, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { Mic, Square } from "lucide-react-native";
import { COLORS, TYPE, SPACING } from "@/constants/theme";
import { useAuthStore } from "@/utils/auth/store";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { useSmartEntryInfo } from "@/hooks/useSmartEntryStatus";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import { grantVoiceConsent, hasVoiceConsent } from "@/utils/smartEntry/voiceConsent";
import VoiceConsentScreen from "@/components/SmartEntry/VoiceConsentScreen";

// Talk to search: the mic in the Services search bar. "Walker free Monday 9am near me" is heard, put in the box and
// searched straight away (utils/searchIntent reads it offline — no AI call per search).
//
// It is the Smart Entry voice pipeline, unchanged: shown only while Smart Entry is on for this person; recorded voice
// goes through /api/smart-entry/transcribe, so its per-person 10-minute / daily / monthly caps and the shared daily cap
// count every spoken search too; otherwise the phone's own dictation (free). Off while the owner has turned anonymous
// insights sharing off (voiceAllowed, same rule as Quick add). Same consent, asked once.
//
// A search is a few words, so a take stops after SEARCH_MAX_SECONDS (fewer paid seconds than a Quick add note).

export const SEARCH_MAX_SECONDS = 15;
const MAX_QUERY = 200;

export function useSearchVoice({ onText }) {
  const info = useSmartEntryInfo();
  const { i18n } = useTranslation();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const [asking, setAsking] = useState(false);
  const checkingRef = useRef(false);

  const dictation = useVoiceInput({ onText, maxLength: MAX_QUERY });
  const recorded = useRecordedVoiceInput({
    onText,
    maxLength: MAX_QUERY,
    maxSeconds: Math.min(SEARCH_MAX_SECONDS, info.maxSeconds || SEARCH_MAX_SECONDS),
  });
  const voice = info.voice ? recorded : dictation;
  const mode = voice.mode === "recorded" ? "recorded" : "dictation";
  const language = String(i18n?.language || "es").slice(0, 2) === "en" ? "en" : "es";
  // base "" — a spoken search replaces what was typed, it never appends to it.
  const record = () => voice.start({ base: "", language });

  const onMic = async () => {
    if (voice.active) {
      voice.stop();
      return;
    }
    if (checkingRef.current) return;
    checkingRef.current = true;
    voice.clearProblem();
    try {
      if (await hasVoiceConsent(userId, mode)) record();
      else setAsking(true);
    } catch {
      setAsking(true);
    } finally {
      checkingRef.current = false;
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

  return {
    shown: info.enabled && voice.available,
    allowed: info.voiceAllowed !== false,
    provider: info.voiceProvider,
    mode,
    voice,
    asking,
    onMic,
    allow,
    notNow: () => setAsking(false),
  };
}

/** The mic, sized for the inside of the search field. Renders nothing when voice is off. */
export function SearchVoiceButton({ search }) {
  const { t } = useTranslation();
  const router = useGuardedRouter();
  if (!search.shown) return null;
  const { voice } = search;
  const busy = voice.status === "starting" || voice.status === "transcribing";
  return (
    <>
      <TouchableOpacity
        testID="discover-voice-mic"
        onPress={search.allowed ? search.onMic : () => router.push("/(tabs)/more/settings")}
        disabled={busy}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={
          !search.allowed
            ? t("discover.voice.needsSharing")
            : voice.active
              ? t("discover.voice.stopLabel")
              : t("discover.voice.startLabel")
        }
        accessibilityState={{ disabled: busy, busy }}
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: voice.active ? COLORS.coral : "transparent",
          opacity: search.allowed ? 1 : 0.5,
        }}
      >
        {busy ? (
          <ActivityIndicator size="small" color={COLORS.coral} />
        ) : voice.active ? (
          <Square size={14} color="#FFF" />
        ) : (
          <Mic size={18} color={COLORS.coral} />
        )}
      </TouchableOpacity>
      <Modal visible={search.asking} animationType="slide" presentationStyle="pageSheet" onRequestClose={search.notNow}>
        {search.asking && (
          <VoiceConsentScreen mode={search.mode} provider={search.provider} onAllow={search.allow} onNotNow={search.notNow} />
        )}
      </Modal>
    </>
  );
}

/** One line under the search field: listening, turning it into text, or what went wrong. */
export function SearchVoiceStatus({ search }) {
  const { t } = useTranslation();
  if (!search.shown) return null;
  const { voice } = search;
  let line = null;
  let testID = "discover-voice-status";
  if (voice.status === "transcribing") line = t("discover.voice.searching");
  else if (voice.active) line = t("discover.voice.listening");
  else if (voice.problem) {
    line = t(`smartEntry.voice.${voice.problem}`);
    testID = `discover-voice-problem-${voice.problem}`;
  }
  if (!line) return null;
  return (
    <View style={{ marginTop: -SPACING.xs, marginBottom: SPACING.sm }}>
      <Text testID={testID} accessibilityLiveRegion="polite" style={[TYPE.footnote, { color: COLORS.warmBrown }]}>
        {line}
      </Text>
    </View>
  );
}

export default SearchVoiceButton;
