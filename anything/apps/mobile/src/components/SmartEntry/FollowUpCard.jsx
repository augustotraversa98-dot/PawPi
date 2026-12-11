import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { Check, Mic, Square, Volume2 } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import DateField from "@/components/DateField";
import TimeField from "@/components/TimeField";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import { fetchQuestionAudio, requestAnswer } from "@/utils/smartEntry/api";
import { answerKind, chipsFor, isPastDate, readAnswerLocally } from "@/utils/smartEntry/followUp";

// The follow-up conversation on Quick add's review screen: ONE question at a time ("¿Qué días corrió Mango?"), the likely
// answers as chips, and a mic to just say it. After a take that came by voice, the question is also read aloud when the
// server can (status.speak); the text is always on screen, so no sound never blocks anything.
//
// An answer only fills the field on the review card below (the owner still taps Save). Spoken answers are read on the
// phone first (free); only what the phone cannot read goes to the server's tiny /answer call (capped per person).

const chipStyle = (selected) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: 4,
  minHeight: 44,
  paddingHorizontal: SPACING.md,
  borderRadius: RADIUS.chip,
  borderWidth: 1.5,
  borderColor: selected ? COLORS.coral : MATERIALS.hairline,
  backgroundColor: MATERIALS.surface,
});

const asDate = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};

// Plays one MP3 from memory: written to the cache, played, then deleted. Any failure is silent (the text is on screen).
async function playQuestion(bytes, current) {
  try {
    const { File, Paths } = require("expo-file-system");
    const { Audio } = require("expo-av");
    const file = new File(Paths.cache, `pawpi-question-${Date.now()}.mp3`);
    file.write(bytes);
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
    const { sound } = await Audio.Sound.createAsync({ uri: file.uri }, { shouldPlay: true });
    current.current = { sound, file };
    sound.setOnPlaybackStatusUpdate((status) => {
      if (status?.didJustFinish) stopQuestion(current);
    });
  } catch {
    // no sound: the question is on screen
  }
}

function stopQuestion(current) {
  const playing = current.current;
  current.current = null;
  if (!playing) return;
  try {
    playing.sound.stopAsync?.().catch(() => {});
    playing.sound.unloadAsync?.().catch(() => {});
  } catch {
    // already unloaded
  }
  try {
    playing.file.delete();
  } catch {
    // already gone
  }
}

export default function FollowUpCard({
  question,
  draft,
  remaining,
  today,
  locale,
  pets = [],
  info,
  speakAloud,
  disabled,
  onAnswer,
  onSkip,
}) {
  const { t } = useTranslation();
  const kind = answerKind(question, draft);
  const chips = useMemo(() => chipsFor(question, draft, { today, pets }), [question, draft, today, pets]);
  const labelOf = useCallback(
    (chip) => {
      const [key, params] = chip.label;
      if (!key) return params;
      const weekday = params?.weekday ? { weekday: t(`smartEntry.followUp.weekday.${params.weekday}`) } : {};
      return t(key, { ...(params || {}), ...weekday });
    },
    [t],
  );
  const [picked, setPicked] = useState([]); // days chosen so far (several at once)
  const [typed, setTyped] = useState("");
  const [reading, setReading] = useState(false);
  const [notUnderstood, setNotUnderstood] = useState(false);
  const key = `${question.item_id}:${question.field}`;

  useEffect(() => {
    setPicked([]);
    setTyped("");
    setNotUnderstood(false);
  }, [key]);

  // Read aloud once per question, only after a spoken take and only when the server can speak.
  const sound = useRef(null);
  useEffect(() => {
    if (!speakAloud || !info?.speak) return undefined;
    let cancelled = false;
    fetchQuestionAudio({ text: question.text, locale }).then((bytes) => {
      if (!cancelled && bytes) playQuestion(bytes, sound);
    });
    return () => {
      cancelled = true;
      stopQuestion(sound);
    };
  }, [key, speakAloud, info?.speak, question.text, locale]);

  const answer = useCallback(
    async (words) => {
      const said = String(words || "").trim();
      if (!said) return;
      setNotUnderstood(false);
      const local = readAnswerLocally(said, question, draft, { today, chips, labelOf });
      if (local !== null && local !== undefined) {
        onAnswer(question, local);
        return;
      }
      setReading(true);
      const period = kind === "days" ? { from: draft.fields.date, to: draft.fields.end_date } : {};
      const result = await requestAnswer({ field: question.field, question: question.text, text: said, locale, today, ...period });
      setReading(false);
      if (result.ok && result.value !== null && result.value !== undefined) onAnswer(question, result.value);
      else setNotUnderstood(true);
    },
    [question, draft, today, chips, labelOf, kind, locale, onAnswer],
  );

  // A spoken answer: its own short take (the box on top keeps the first sentence).
  const heard = useRef("");
  const onText = useCallback((value) => {
    heard.current = value;
  }, []);
  const dictation = useVoiceInput({ onText, maxLength: 300 });
  const recorded = useRecordedVoiceInput({
    onText,
    maxLength: 300,
    maxSeconds: Math.min(info?.maxSeconds || 30, 30),
    keyterms: pets.map((p) => p.name).filter(Boolean),
  });
  const voice = info?.voice ? recorded : dictation;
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
    if (said.trim()) answer(said);
  }, [voice.active, answer]);
  const cancelVoice = voice.cancel;
  useEffect(() => () => cancelVoice(), [key, cancelVoice]);

  const onMic = () => {
    if (voice.active) {
      voice.stop();
      return;
    }
    stopQuestion(sound);
    heard.current = "";
    voice.clearProblem?.();
    voice.start({ base: "", language: locale });
  };

  const busy = disabled || reading || voice.active;
  const toggleDay = (day) => setPicked((current) => (current.includes(day) ? current.filter((d) => d !== day) : [...current, day]));

  let control = null;
  if (kind === "days") {
    control = (
      <>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm }}>
          {chips.map((chip) => {
            const selected = picked.includes(chip.value);
            return (
              <TouchableOpacity
                key={chip.id}
                testID={`follow-up-chip-${chip.id}`}
                disabled={busy}
                onPress={() => toggleDay(chip.value)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected, disabled: busy }}
                style={chipStyle(selected)}
              >
                {selected && <Check size={14} color={COLORS.coral} />}
                <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: selected ? "800" : "600" }]}>{labelOf(chip)}</Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            testID="follow-up-all-days"
            disabled={busy}
            onPress={() => onAnswer(question, chips.map((c) => c.value))}
            accessibilityRole="button"
            style={chipStyle(false)}
          >
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>{t("smartEntry.followUp.everyDay")}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="follow-up-unsure-days"
            disabled={busy}
            onPress={() => onAnswer(question, "unsure")}
            accessibilityRole="button"
            style={chipStyle(false)}
          >
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>{t("smartEntry.followUp.unsureDays")}</Text>
          </TouchableOpacity>
        </View>
        {picked.length > 0 && (
          <TouchableOpacity
            testID="follow-up-confirm-days"
            disabled={busy}
            onPress={() => onAnswer(question, picked)}
            accessibilityRole="button"
            style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center", paddingHorizontal: SPACING.lg, borderRadius: RADIUS.chip, backgroundColor: COLORS.coral }}
          >
            <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>{t("smartEntry.followUp.confirmDays", { count: picked.length })}</Text>
          </TouchableOpacity>
        )}
      </>
    );
  } else if (chips.length > 0 || kind === "date") {
    control = (
      <>
        {chips.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm }}>
            {chips.map((chip) => (
              <TouchableOpacity
                key={chip.id}
                testID={`follow-up-chip-${chip.id}`}
                disabled={busy}
                onPress={() => onAnswer(question, chip.value)}
                accessibilityRole="button"
                style={chipStyle(false)}
              >
                <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "600" }]}>{labelOf(chip)}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        {kind === "date" && (
          <View pointerEvents={busy ? "none" : "auto"}>
            <DateField
              testID="follow-up-date"
              value=""
              onChange={(day) => day && onAnswer(question, day)}
              placeholder={t("smartEntry.followUp.otherDate")}
              maximumDate={isPastDate(question, draft) ? asDate(today) : undefined}
              minimumDate={isPastDate(question, draft) ? undefined : asDate(today)}
            />
          </View>
        )}
      </>
    );
  } else if (kind === "time" || kind === "times") {
    control = (
      <View pointerEvents={busy ? "none" : "auto"}>
        <TimeField testID="follow-up-time" value="" onChange={(time) => time && onAnswer(question, kind === "times" ? [time] : time)} />
      </View>
    );
  } else {
    control = (
      <View style={{ flexDirection: "row", gap: SPACING.sm, alignItems: "center" }}>
        <TextInput
          testID="follow-up-text"
          value={typed}
          onChangeText={setTyped}
          editable={!busy}
          maxLength={120}
          keyboardType={kind === "number" ? "decimal-pad" : "default"}
          returnKeyType="done"
          onSubmitEditing={() => answer(typed)}
          accessibilityLabel={question.text}
          placeholder={t("smartEntry.followUp.typeAnswer")}
          placeholderTextColor={COLORS.mutedBrown}
          style={[
            TYPE.body,
            { flex: 1, backgroundColor: MATERIALS.surface, borderRadius: RADIUS.control, borderWidth: 1, borderColor: MATERIALS.hairline, padding: SPACING.md, color: COLORS.warmBrown },
          ]}
        />
        <TouchableOpacity
          testID="follow-up-send"
          disabled={busy || !typed.trim()}
          onPress={() => answer(typed)}
          accessibilityRole="button"
          accessibilityLabel={t("smartEntry.followUp.ok")}
          style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: SPACING.md, borderRadius: RADIUS.chip, backgroundColor: COLORS.coral, opacity: busy || !typed.trim() ? 0.5 : 1 }}
        >
          <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>{t("smartEntry.followUp.ok")}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View
      testID="quick-add-follow-up"
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: MATERIALS.surface, borderRadius: RADIUS.card, borderWidth: 1.5, borderColor: COLORS.coral, padding: SPACING.lg, gap: SPACING.md }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
        {speakAloud && info?.speak && <Volume2 size={18} color={COLORS.coral} />}
        <Text testID="follow-up-question" accessibilityRole="header" style={[TYPE.headline, { flex: 1, color: COLORS.warmBrown, fontWeight: "800" }]}>
          {question.text}
        </Text>
      </View>
      {remaining > 1 && (
        <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t("smartEntry.followUp.more", { count: remaining - 1 })}</Text>
      )}
      {control}
      {reading && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
          <ActivityIndicator color={COLORS.coral} />
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("smartEntry.followUp.reading")}</Text>
        </View>
      )}
      {notUnderstood && (
        <Text testID="follow-up-not-understood" style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {t("smartEntry.followUp.notUnderstood")}
        </Text>
      )}
      {!!voice.problem && <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]}>{t(`smartEntry.voice.${voice.problem}`)}</Text>}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}>
        {voice.available && (
          <TouchableOpacity
            testID="follow-up-mic"
            disabled={disabled || reading}
            onPress={onMic}
            accessibilityRole="button"
            accessibilityLabel={t(voice.active ? "smartEntry.followUp.stop" : "smartEntry.followUp.say")}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm, minHeight: 44, paddingHorizontal: SPACING.lg, borderRadius: RADIUS.chip, backgroundColor: COLORS.coral }}
          >
            {voice.active ? <Square size={16} color="#FFF" /> : <Mic size={18} color="#FFF" />}
            <Text style={[TYPE.subhead, { color: "#FFF", fontWeight: "800" }]}>
              {t(voice.active ? "smartEntry.followUp.stop" : "smartEntry.followUp.say")}
            </Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity testID="follow-up-skip" disabled={busy} onPress={() => onSkip(question)} accessibilityRole="button" hitSlop={10}>
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, fontWeight: "700" }]}>{t("smartEntry.followUp.skip")}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
