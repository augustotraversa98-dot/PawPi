import React from "react";
import { View, Text, TouchableOpacity, ScrollView, Linking } from "react-native";
import { useTranslation } from "react-i18next";
import { Mic } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING } from "@/constants/theme";
import { PRIVACY_POLICY_URL } from "@/constants/legal";
import { withAppLanguage } from "@/utils/webLinks";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// Shown in a pageSheet Modal: full screen and edge-to-edge on Android (SDK 54), so the content needs the
// status / navigation bar insets (zero when there is no SafeAreaProvider, e.g. isolated tests).
function useInsetsOrZero() {
  try {
    return useSafeAreaInsets() || { top: 0, bottom: 0 };
  } catch {
    return { top: 0, bottom: 0 };
  }
}

// Shown once, before the microphone is first used in Quick add (Apple 5.1.2(i): name who receives the data and ask first):
// the phone's speech recognizer (on iPhone this can involve Apple), PawPi's server and Anthropic for the text, and that
// PawPi stores no audio. The caller owns what each button does.
// The provider names shown when the app records (mode "recorded"): who turns the recording into text.
const PROVIDER_NAMES = { assemblyai: "AssemblyAI", deepgram: "Deepgram", elevenlabs: "ElevenLabs" };

export default function VoiceConsentScreen({ onAllow, onNotNow, mode = "dictation", provider = null }) {
  const { t } = useTranslation();
  const insets = useInsetsOrZero();
  const paragraph = [TYPE.body, { color: COLORS.mutedBrown, marginTop: SPACING.md, textAlign: "center", lineHeight: 21 }];

  return (
    <ScrollView
      testID="voice-consent"
      style={{ flex: 1, backgroundColor: COLORS.cream }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "center",
        padding: 24,
        paddingTop: 24 + (insets.top || 0),
        paddingBottom: 48 + (insets.bottom || 0),
      }}
    >
      <View style={{ alignItems: "center" }}>
        <Mic size={40} color={COLORS.coral} />
        <Text
          accessibilityRole="header"
          style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown, marginTop: SPACING.lg, textAlign: "center" }]}
        >
          {t("smartEntry.voiceConsent.title")}
        </Text>
        {mode === "recorded" ? (
          <Text testID="voice-consent-recorded" style={paragraph}>
            {t("smartEntry.voiceConsent.recorded", {
              provider: PROVIDER_NAMES[provider] || t("smartEntry.voiceConsent.providerFallback"),
            })}
          </Text>
        ) : (
          <Text style={paragraph}>{t("smartEntry.voiceConsent.recognizer")}</Text>
        )}
        <Text style={paragraph}>{t("smartEntry.voiceConsent.text")}</Text>
        <Text style={paragraph}>
          {t(mode === "recorded" ? "smartEntry.voiceConsent.audioRecorded" : "smartEntry.voiceConsent.audio")}
        </Text>
        {PRIVACY_POLICY_URL ? (
          <TouchableOpacity
            testID="voice-consent-privacy"
            accessibilityRole="link"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => Linking.openURL(withAppLanguage(PRIVACY_POLICY_URL)).catch(() => {})}
            style={{ marginTop: SPACING.lg, paddingVertical: 4 }}
          >
            <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700", textDecorationLine: "underline" }]}>
              {t("smartEntry.voiceConsent.privacyLink")}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <TouchableOpacity
        testID="voice-consent-allow"
        accessibilityRole="button"
        onPress={onAllow}
        style={{
          marginTop: SPACING.xxl,
          backgroundColor: COLORS.coral,
          borderRadius: RADIUS.control,
          minHeight: 52,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text style={[TYPE.headline, { color: "#FFF", fontWeight: "800" }]}>{t("smartEntry.voiceConsent.allow")}</Text>
      </TouchableOpacity>
      <TouchableOpacity
        testID="voice-consent-not-now"
        accessibilityRole="button"
        onPress={onNotNow}
        style={{ marginTop: SPACING.sm, minHeight: 48, justifyContent: "center", alignItems: "center" }}
      >
        <Text style={[TYPE.headline, { color: COLORS.mutedBrown, fontWeight: "700" }]}>{t("smartEntry.voiceConsent.notNow")}</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
