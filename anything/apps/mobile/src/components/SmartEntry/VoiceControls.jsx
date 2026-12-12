import React, { useRef, useState } from "react";
import { View, Text, TouchableOpacity, Modal, Linking } from "react-native";
import { useTranslation } from "react-i18next";
import { Check, Mic, Square } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useAuthStore } from "@/utils/auth/store";
import { grantVoiceConsent, hasVoiceConsent } from "@/utils/smartEntry/voiceConsent";
import VoiceConsentScreen from "./VoiceConsentScreen";

// The microphone button and the dictation language under the Quick add text box. Renders NOTHING when the build has no
// speech module, so typing works exactly as before. State is never shown by colour alone: the button changes its words and
// icon, the chosen language carries a tick, and screen readers get labels and states.

const LANGUAGES = ["es", "en"];

export default function VoiceControls({ voice, text, disabled, defaultLanguage, provider = null }) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const [language, setLanguage] = useState(defaultLanguage === "en" ? "en" : "es");
  const [asking, setAsking] = useState(false);
  // The consent lookup is async: a second tap before it resolves used to start dictation twice.
  const checkingRef = useRef(false);

  if (!voice.available) return null;

  const mode = voice.mode === "recorded" ? "recorded" : "dictation";
  // Never ends on a thinking pause: the words go into the box and the person taps Stop when done (nothing is sent before
  // Review anyway).
  const record = () => voice.start({ base: text, language, autoStop: false });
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
      // Storage unreadable: ask again rather than an unhandled rejection and a dead mic button.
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
      // Not remembered this time; the person just agreed, so dictation still starts.
    }
    record();
  };

  const languageName = t(`smartEntry.voice.${language}`);

  return (
    <View style={{ gap: SPACING.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.md }}>
        <TouchableOpacity
          testID="voice-mic"
          onPress={onMic}
          disabled={disabled || voice.status === "starting" || voice.status === "transcribing"}
          accessibilityRole="button"
          accessibilityLabel={
            voice.active ? t("smartEntry.voice.stopLabel") : t("smartEntry.voice.startLabel", { language: languageName })
          }
          accessibilityState={{ disabled: !!disabled || voice.status === "starting", busy: voice.status === "starting" }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            minHeight: 44,
            paddingHorizontal: SPACING.lg,
            borderRadius: RADIUS.chip,
            borderWidth: 1.5,
            borderColor: COLORS.coral,
            backgroundColor: voice.active ? COLORS.coral : MATERIALS.surface,
            opacity: disabled ? 0.6 : 1,
          }}
        >
          {voice.active ? <Square size={16} color="#FFF" /> : <Mic size={18} color={COLORS.coral} />}
          <Text style={[TYPE.headline, { fontWeight: "800", color: voice.active ? "#FFF" : COLORS.coral }]}>
            {t(voice.active ? "smartEntry.voice.stop" : "smartEntry.voice.start")}
          </Text>
        </TouchableOpacity>

        <View accessibilityLabel={t("smartEntry.voice.language")} style={{ flexDirection: "row", gap: SPACING.xs }}>
          {LANGUAGES.map((code) => {
            const selected = language === code;
            const locked = !!disabled || voice.active;
            return (
              <TouchableOpacity
                key={code}
                testID={`voice-language-${code}`}
                onPress={() => setLanguage(code)}
                disabled={locked}
                accessibilityRole="radio"
                accessibilityLabel={`${t("smartEntry.voice.language")}: ${t(`smartEntry.voice.${code}`)}`}
                accessibilityState={{ selected, disabled: locked }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  minHeight: 44,
                  paddingHorizontal: SPACING.md,
                  borderRadius: RADIUS.chip,
                  borderWidth: 1.5,
                  borderColor: selected ? COLORS.coral : MATERIALS.hairline,
                  backgroundColor: MATERIALS.surface,
                  opacity: locked ? 0.6 : 1,
                }}
              >
                {selected && <Check size={14} color={COLORS.coral} />}
                <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: selected ? "800" : "600" }]}>
                  {code.toUpperCase()}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {voice.active && (
        <Text testID="voice-status" accessibilityLiveRegion="polite" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {voice.status === "transcribing"
            ? t("smartEntry.voice.transcribing")
            : voice.listening && typeof voice.secondsLeft === "number"
              ? t("smartEntry.voice.recordingLeft", { count: voice.secondsLeft })
              : t(voice.listening ? "smartEntry.voice.listening" : "smartEntry.voice.starting")}
        </Text>
      )}

      {!!voice.problem && (
        <View testID={`voice-problem-${voice.problem}`} accessibilityLiveRegion="polite" style={{ gap: SPACING.xs }}>
          <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]}>{t(`smartEntry.voice.${voice.problem}`)}</Text>
          {(voice.problem === "permission" || voice.problem === "unavailable") && (
            <TouchableOpacity
              testID="voice-open-settings"
              accessibilityRole="link"
              onPress={() => {
                try {
                  Linking.openSettings()?.catch?.(() => {});
                } catch {
                  // no settings screen to open: nothing else to offer
                }
              }}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800", textDecorationLine: "underline" }]}>
                {t("smartEntry.voice.openSettings")}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <Modal visible={asking} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setAsking(false)}>
        {asking && <VoiceConsentScreen mode={mode} provider={provider} onAllow={allow} onNotNow={() => setAsking(false)} />}
      </Modal>
    </View>
  );
}
