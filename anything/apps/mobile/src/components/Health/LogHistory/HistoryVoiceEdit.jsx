// Registrar > Historial by voice (Tats, Dec 2026: "these fields should also be possible to be edited with the voice ... the
// voice would mention it and the user accepts or not", e.g. "agregá una nota a la cena de ayer: Mango comió muy rápido y
// después le agarraron calambres").
//
// The owner taps the mic and says the change. When the take ends it is sent at once (no extra "Review" tap), the server
// PROPOSES which entry and which note, and each proposal shows the entry and the exact words with "Aceptar" / "No". Only
// an accepted one is saved, through the same PATCH the note sheet uses (onApply). Shown only while voice logging is live
// for this person (the Quick add switch) and they may change the dog's notes.

import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import VoiceControls from "@/components/SmartEntry/VoiceControls";
import { COLORS, TYPE, SPACING, RADIUS, MATERIALS } from "@/constants/theme";
import { useSmartEntryInfo } from "@/hooks/useSmartEntryStatus";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import { MAX_TEXT_LENGTH, requestHistoryEdit } from "@/utils/smartEntry/api";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { formatLocalDate, formatLocalTime } from "@/utils/localeDateTime";
import { historyTitle } from "@/utils/logHistory";

const keyOf = (e) => `${e.type}:${e.id}`;

/** The voice part of Historial, or nothing while voice logging is off for this person. */
export default function HistoryVoiceEdit({ petId, petName, entries, onApply }) {
  const info = useSmartEntryInfo();
  if (!info.enabled || !petId) return null;
  return <VoicePanel info={info} petId={petId} petName={petName} entries={entries} onApply={onApply} />;
}

function VoicePanel({ info, petId, petName, entries, onApply }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [state, setState] = useState("idle"); // idle | thinking | ready | problem
  const [problem, setProblem] = useState(null);
  const [question, setQuestion] = useState("");
  const [edits, setEdits] = useState([]); // [{ ...edit, status: "open" | "saving" | "saved" | "rejected" }]
  const busy = useRef(false);

  const dictation = useVoiceInput({ onText: setText, maxLength: MAX_TEXT_LENGTH });
  const recorded = useRecordedVoiceInput({
    onText: setText,
    maxLength: MAX_TEXT_LENGTH,
    maxSeconds: info.maxSeconds,
    keyterms: petName ? [petName] : [],
    live: info.live,
    petId,
  });
  const voice = info.voice ? recorded : dictation;
  const lang = String(i18n?.language || "es").startsWith("en") ? "en" : "es";

  const propose = async (said) => {
    if (busy.current) return;
    busy.current = true;
    setState("thinking");
    setProblem(null);
    setQuestion("");
    setEdits([]);
    const answer = await requestHistoryEdit({ petId, text: said, locale: lang, today: getLocalPostDateString() });
    busy.current = false;
    if (!answer.ok) {
      setProblem(answer.reason);
      setState("problem");
      return;
    }
    setEdits(answer.edits.map((e) => ({ ...e, status: "open" })));
    setQuestion(answer.question || "");
    setState("ready");
  };

  // The take ended (stopped, timed out or transcribed) with words: ask right away.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !voice.active && text.trim()) propose(text.trim());
    wasActive.current = voice.active;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.active]);

  // A new take starts clean.
  useEffect(() => {
    if (voice.active) {
      setText("");
      setEdits([]);
      setQuestion("");
      setProblem(null);
      setState("idle");
    }
  }, [voice.active]);

  // No way to record in this build (no speech module and no server transcription): nothing to show.
  if (!voice.available) return null;

  const setStatus = (key, status) => setEdits((list) => list.map((e) => (keyOf(e) === key ? { ...e, status } : e)));
  const accept = async (edit) => {
    const key = keyOf(edit);
    setStatus(key, "saving");
    try {
      await onApply(edit);
      setStatus(key, "saved");
    } catch {
      setStatus(key, "open"); // onApply already told the owner it could not be saved
    }
  };

  const describe = (edit) => {
    const entry = entries.find((e) => keyOf(e) === keyOf(edit)) ?? edit;
    const when = [
      formatLocalDate(edit.at, { weekday: "long", day: "numeric", month: "long" }),
      formatLocalTime(edit.at, { hour: "2-digit", minute: "2-digit" }),
    ]
      .filter(Boolean)
      .join(" · ");
    return { title: historyTitle(entry, t), when };
  };

  return (
    <View
      testID="log-history-voice"
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: MATERIALS.hairline,
        padding: SPACING.md,
        gap: SPACING.sm,
        marginBottom: SPACING.md,
      }}
    >
      <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800" }]}>{t("health.logHistory.voice.title")}</Text>
      <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("health.logHistory.voice.hint", { pet: petName || "" })}</Text>
      <VoiceControls
        voice={voice}
        text=""
        disabled={state === "thinking"}
        defaultLanguage={lang}
        provider={info.voiceProvider}
      />

      {!!text && !voice.active && (
        <Text testID="log-history-voice-heard" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t("health.logHistory.voice.heard", { text })}
        </Text>
      )}

      {state === "thinking" && (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
          <ActivityIndicator color={COLORS.coral} />
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("health.logHistory.voice.thinking")}</Text>
        </View>
      )}

      {state === "problem" && (
        <Text testID={`log-history-voice-problem-${problem}`} accessibilityLiveRegion="polite" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t(`health.logHistory.voice.problem.${problem}`, { defaultValue: t("health.logHistory.voice.problem.failed") })}
        </Text>
      )}

      {state === "ready" && edits.length === 0 && (
        <Text testID="log-history-voice-nothing" accessibilityLiveRegion="polite" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {question || t("health.logHistory.voice.nothing")}
        </Text>
      )}

      {edits.map((edit) => {
        const key = keyOf(edit);
        const { title, when } = describe(edit);
        const change =
          edit.action === "remove_note"
            ? t("health.logHistory.voice.removeNote", { note: edit.previous || "" })
            : t(edit.action === "replace_note" ? "health.logHistory.voice.replaceNote" : "health.logHistory.voice.addNote", {
                note: edit.added || edit.note || "",
              });
        return (
          <View
            key={key}
            testID={`log-history-voice-edit-${key}`}
            style={{ borderRadius: RADIUS.card, backgroundColor: COLORS.cream, padding: SPACING.md, gap: SPACING.xs }}
          >
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800" }]}>{title}</Text>
            {!!when && <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{when}</Text>}
            <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{change}</Text>
            {edit.status === "saved" ? (
              <Text testID={`log-history-voice-saved-${key}`} accessibilityLiveRegion="polite" style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]}>
                {t("health.logHistory.voice.saved")}
              </Text>
            ) : edit.status === "rejected" ? (
              <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("health.logHistory.voice.rejected")}</Text>
            ) : (
              <View style={{ flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.xs }}>
                <TouchableOpacity
                  testID={`log-history-voice-accept-${key}`}
                  accessibilityRole="button"
                  accessibilityLabel={t("health.logHistory.voice.acceptA11y", { title })}
                  accessibilityState={{ disabled: edit.status === "saving", busy: edit.status === "saving" }}
                  disabled={edit.status === "saving"}
                  onPress={() => accept(edit)}
                  style={{
                    minHeight: 44,
                    paddingHorizontal: SPACING.lg,
                    borderRadius: RADIUS.chip,
                    backgroundColor: COLORS.coral,
                    justifyContent: "center",
                    opacity: edit.status === "saving" ? 0.6 : 1,
                  }}
                >
                  <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>{t("health.logHistory.voice.accept")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID={`log-history-voice-reject-${key}`}
                  accessibilityRole="button"
                  accessibilityLabel={t("health.logHistory.voice.rejectA11y", { title })}
                  disabled={edit.status === "saving"}
                  onPress={() => setStatus(key, "rejected")}
                  style={{
                    minHeight: 44,
                    paddingHorizontal: SPACING.lg,
                    borderRadius: RADIUS.chip,
                    borderWidth: 1.5,
                    borderColor: MATERIALS.hairline,
                    justifyContent: "center",
                  }}
                >
                  <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700" }]}>{t("health.logHistory.voice.reject")}</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
