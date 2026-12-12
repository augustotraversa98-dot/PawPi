import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator, Modal } from "react-native";
import { useTranslation } from "react-i18next";
import { Mic, Square, Volume2 } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import { fetchQuestionAudio, requestPetProfile } from "@/utils/smartEntry/api";
import { playQuestion, stopQuestion } from "@/utils/smartEntry/playAudio";
import { grantVoiceConsent, hasVoiceConsent } from "@/utils/smartEntry/voiceConsent";
import { getLocalPostDateString } from "@/utils/dateUtils";
import VoiceConsentScreen from "@/components/SmartEntry/VoiceConsentScreen";

// Onboarding by voice: a mic on top of each onboarding step. On the first step the owner can describe the whole pet ("Es
// una periquito, se llama Kiwi, nació en marzo de 2024"); on the others, just answer that step ("pesa 35 gramos"). What
// was said goes to /api/smart-entry/pet-profile and comes back as checked fields; the wizard fills them and moves on to the
// first step still missing. The fields below always stay editable by hand, so voice is never the only way.
//
// Same Smart Entry voice pipeline and caps as Quick add (recorded → /transcribe, else the phone's own dictation) and the same
// consent, asked once. After a spoken answer, the next step's question is read aloud when the server can (status.speak).
// Personal: `person` greets the owner by first name on the first step ("Hola Augusto, contame de tu mascota"); `intro`
// ("Genial, Augusto, hablemos de Mango.") opens the first step after the pet has a name, shown and read before its question.

const MAX_SECONDS = 45;

export default function VoiceSetupBar({ asking, hero, question, intro, person, speakAloud, info, keyterms = [], onFields, onSpoken }) {
  const { t, i18n } = useTranslation();
  // Looked up lazily: the auth store pulls in the shared query client, which onboarding does not otherwise need.
  const userId = require("@/utils/auth/store").useAuthStore((s) => s.auth?.user?.id);
  const locale = String(i18n?.language || "es").slice(0, 2) === "en" ? "en" : "es";
  const [reading, setReading] = useState(false);
  const [notUnderstood, setNotUnderstood] = useState(false);
  const [problem, setProblem] = useState(null);
  const [consent, setConsent] = useState(false);

  const heard = useRef("");
  // What is being said, shown while the owner talks (a take ends only when they tap Listo).
  const [liveText, setLiveText] = useState("");
  const onText = useCallback((value) => {
    heard.current = value;
    setLiveText(value);
  }, []);
  const dictation = useVoiceInput({ onText, maxLength: 1500 });
  const recorded = useRecordedVoiceInput({
    onText,
    maxLength: 1500,
    maxSeconds: Math.min(info?.maxSeconds || MAX_SECONDS, MAX_SECONDS),
    keyterms,
    live: info?.live,
  });
  const voice = info?.voice ? recorded : dictation;
  const mode = voice.mode === "recorded" ? "recorded" : "dictation";

  // The step's question read aloud, once per step, only after the owner answered the previous one by voice.
  const sound = useRef(null);
  useEffect(() => {
    if (!speakAloud || !info?.speak || !question) return undefined;
    let cancelled = false;
    fetchQuestionAudio({ text: intro ? `${intro} ${question}` : question, locale }).then((bytes) => {
      if (!cancelled && bytes) playQuestion(bytes, sound);
    });
    return () => {
      cancelled = true;
      stopQuestion(sound);
    };
  }, [asking, speakAloud, info?.speak, question, intro, locale]);

  const read = useCallback(
    async (words) => {
      const said = String(words || "").trim();
      if (!said) return;
      setReading(true);
      setNotUnderstood(false);
      setProblem(null);
      const result = await requestPetProfile({ text: said, locale, today: getLocalPostDateString(), asking });
      setReading(false);
      if (!result.ok) {
        setProblem(result.reason === "offline" ? "network" : result.reason === "busy" ? "busy" : "failed");
        return;
      }
      if (Object.keys(result.fields).length === 0) {
        setNotUnderstood(true);
        return;
      }
      onSpoken?.();
      onFields(result.fields);
    },
    [asking, locale, onFields, onSpoken],
  );

  const wasActive = useRef(false);
  useEffect(() => {
    if (voice.active) {
      wasActive.current = true;
      return;
    }
    if (!wasActive.current) return;
    wasActive.current = false;
    const said = heard.current;
    heard.current = "";
    if (said.trim()) read(said);
  }, [voice.active, read]);
  const cancelVoice = voice.cancel;
  useEffect(() => () => cancelVoice(), [asking, cancelVoice]);

  const record = () => {
    stopQuestion(sound);
    heard.current = "";
    setLiveText("");
    voice.clearProblem?.();
    // Never ends on a thinking pause (Tats, 2026-12-12: "I paused and it filled the form"): the owner taps Listo.
    voice.start({ base: "", language: locale, autoStop: false });
  };
  const checking = useRef(false);
  const onMic = async () => {
    if (voice.active) {
      voice.stop();
      return;
    }
    if (checking.current) return;
    checking.current = true;
    setNotUnderstood(false);
    setProblem(null);
    try {
      if (await hasVoiceConsent(userId, mode)) record();
      else setConsent(true);
    } catch {
      setConsent(true);
    } finally {
      checking.current = false;
    }
  };
  const allow = async () => {
    setConsent(false);
    try {
      await grantVoiceConsent(userId, mode);
    } catch {
      // not remembered this time; they just agreed, so the take still starts
    }
    record();
  };

  if (!voice.available) return null;
  const busy = reading || voice.status === "starting" || voice.status === "transcribing";
  const label = voice.active ? t("onboarding.voice.stop") : hero ? t("onboarding.voice.start") : t("onboarding.voice.answer");
  const shownProblem = voice.problem || problem;

  return (
    <View
      testID="onboarding-voice"
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1.5,
        borderColor: hero ? COLORS.coral : MATERIALS.hairline,
        padding: hero ? SPACING.lg : SPACING.md,
        gap: SPACING.sm,
        marginBottom: SPACING.md,
      }}
    >
      {!hero && !!intro && (
        <Text testID="onboarding-voice-intro" style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800" }]}>
          {intro}
        </Text>
      )}
      {hero && (
        <>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>{person ? t("onboarding.voice.titleNamed", { person }) : t("onboarding.voice.title")}
          </Text>
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("onboarding.voice.example")}</Text>
        </>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
        <TouchableOpacity
          testID="onboarding-voice-mic"
          onPress={onMic}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: busy, busy }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACING.sm,
            minHeight: 44,
            paddingHorizontal: SPACING.lg,
            borderRadius: RADIUS.chip,
            backgroundColor: COLORS.coral,
            opacity: busy ? 0.7 : 1,
          }}
        >
          {busy ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : voice.active ? (
            <Square size={16} color="#FFF" />
          ) : (
            <Mic size={18} color="#FFF" />
          )}
          <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>{busy ? t("onboarding.voice.reading") : label}</Text>
        </TouchableOpacity>
        {!hero && speakAloud && info?.speak && <Volume2 size={18} color={COLORS.coral} />}
        {voice.active && voice.secondsLeft != null && voice.secondsLeft <= 10 && (
          <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("onboarding.voice.secondsLeft", { count: voice.secondsLeft })}</Text>
        )}
      </View>
      {voice.active && !!liveText && (
        <Text testID="onboarding-voice-live" numberOfLines={5} style={[TYPE.body, { color: COLORS.mutedBrown }]}>
          {liveText}
        </Text>
      )}
      {notUnderstood && (
        <Text testID="onboarding-voice-not-understood" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t("onboarding.voice.notUnderstood")}
        </Text>
      )}
      {!!shownProblem && <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]}>{t(`smartEntry.voice.${shownProblem}`)}</Text>}
      <Modal visible={consent} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setConsent(false)}>
        {consent && <VoiceConsentScreen mode={mode} provider={info?.voiceProvider} onAllow={allow} onNotNow={() => setConsent(false)} />}
      </Modal>
    </View>
  );
}
