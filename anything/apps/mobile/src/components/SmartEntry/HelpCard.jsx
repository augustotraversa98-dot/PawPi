import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { useTranslation } from "react-i18next";
import { Bell, ClipboardList, FileText, Volume2 } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { fetchKnownTopics, fetchQuestionAudio } from "@/utils/smartEntry/api";
import { playQuestion, stopQuestion } from "@/utils/smartEntry/playAudio";
import { planCatchUp } from "@/utils/smartEntry/catchUp";
import { guidedTopicsFor } from "@/utils/smartEntry/guided";

// "¿Qué podés hacer?": Claude read the sentence as a request for help, so Quick add answers with what it can do for this pet
// and three ways to start, all on the first frame. What is still missing on the pet's file is added to the sentence when it
// arrives (never a button popping in). Read aloud once after a spoken take, when the server can speak.

const row = {
  flexDirection: "row",
  alignItems: "center",
  gap: SPACING.sm,
  minHeight: 48,
  paddingHorizontal: SPACING.md,
  borderRadius: RADIUS.control,
  borderWidth: 1.5,
  borderColor: MATERIALS.hairline,
  backgroundColor: MATERIALS.surface,
};

/** The sentence: what Quick add can do, and up to three things still missing on the pet's file. */
export function helpSentences(t, { name, missing = [] }) {
  const intro = t("smartEntry.help.intro", { name });
  if (missing.length === 0) return intro;
  const labels = missing.slice(0, 3).map((topic) => t(`smartEntry.catchUp.label.${topic}`).toLowerCase());
  return `${intro} ${t("smartEntry.help.missing", { name, list: labels.join(", ") })}`;
}

export default function HelpCard({ pet, today, locale, info, speakAloud, onComplete, onRecords, onReminder }) {
  const { t } = useTranslation();
  const [missing, setMissing] = useState(null); // null while reading what is on file
  const name = pet?.name || "";

  useEffect(() => {
    if (pet?.id == null) {
      setMissing([]);
      return undefined;
    }
    let alive = true;
    fetchKnownTopics({ petId: pet.id, today })
      .then((known) => {
        if (alive) setMissing(known ? planCatchUp(guidedTopicsFor(pet.species), known, today).ask : []);
      })
      .catch(() => alive && setMissing([]));
    return () => {
      alive = false;
    };
  }, [pet?.id, pet?.species, today]);

  const text = helpSentences(t, { name, missing: missing || [] });

  // Read aloud once, after what is missing is known (so the whole answer is said in one go).
  const sound = useRef(null);
  const spoke = useRef(false);
  useEffect(() => {
    if (!speakAloud || !info?.speak || missing === null || spoke.current) return undefined;
    spoke.current = true;
    let cancelled = false;
    fetchQuestionAudio({ text, locale, petId: pet?.id }).then((bytes) => {
      if (!cancelled && bytes) playQuestion(bytes, sound);
    });
    return () => {
      cancelled = true;
    };
  }, [speakAloud, info?.speak, missing, text, locale, pet?.id]);
  useEffect(() => () => stopQuestion(sound), []);

  const option = (testID, Icon, label, onPress) => (
    <TouchableOpacity
      testID={testID}
      onPress={() => {
        stopQuestion(sound);
        onPress();
      }}
      accessibilityRole="button"
      style={row}
    >
      <Icon size={18} color={COLORS.coral} />
      <Text style={[TYPE.subhead, { flex: 1, color: COLORS.warmBrown, fontWeight: "700" }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View
      testID="quick-add-help"
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: MATERIALS.surface, borderRadius: RADIUS.card, borderWidth: 1.5, borderColor: COLORS.coral, padding: SPACING.lg, gap: SPACING.md }}
    >
      <View style={{ flexDirection: "row", gap: SPACING.sm }}>
        {speakAloud && info?.speak && <Volume2 size={18} color={COLORS.coral} />}
        <Text testID="quick-add-help-text" style={[TYPE.body, { flex: 1, color: COLORS.warmBrown }]}>
          {text}
        </Text>
      </View>
      {option("quick-add-help-complete", ClipboardList, t("smartEntry.help.complete", { name }), onComplete)}
      {option("quick-add-help-records", FileText, t("smartEntry.help.records"), onRecords)}
      {option("quick-add-help-reminder", Bell, t("smartEntry.help.reminder"), onReminder)}
    </View>
  );
}
