import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { Bell, Check } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { reminderRoutine } from "@/utils/smartEntry/catchUp";
import { fetchQuestionAudio } from "@/utils/smartEntry/api";
import { playQuestion, stopQuestion } from "@/utils/smartEntry/playAudio";

// Guided Quick add's opening card: "Hola Augusto, hablemos de Mango." For someone who joined the pet with a code, what the
// other person already filled in, what is still missing, and a one-tap reminder for each due date that has none. Read aloud
// once when the server can speak (the person just tapped to get here, so the sound is expected).

/** One known topic as a short line: "Vacuna antirrábica: 3 mar 2026 · vence 3 mar 2027". */
export function knownLine(t, topic, facts) {
  const label = t(`smartEntry.catchUp.label.${topic}`);
  const parts = [];
  if (facts.product) parts.push(facts.product);
  if (facts.last) parts.push(formatDisplayDate(facts.last));
  if (facts.due) parts.push(t("smartEntry.catchUp.due", { date: formatDisplayDate(facts.due) }));
  if (facts.count) parts.push(t("smartEntry.catchUp.reminders", { count: facts.count }));
  if (facts.value) parts.push(`${facts.value} ${facts.unit || ""}`.trim());
  if (Array.isArray(facts.names) && facts.names.length) parts.push(facts.names.join(", "));
  return parts.length ? `${label}: ${parts.join(" · ")}` : label;
}

/** The greeting and what is missing, as the sentences shown first and read aloud. */
export function introSentences(t, { person, petName, ownerName, joined, plan }) {
  const named = person ? "Named" : "";
  const greeting = joined
    ? t(`smartEntry.catchUp.${ownerName ? "joinedByOwner" : "joined"}${named}`, { person, name: petName, owner: ownerName })
    : t(`smartEntry.catchUp.hello${named}`, { person, name: petName });
  const missing = plan.ask.filter((topic) => !plan.overdue.includes(topic));
  const labels = missing.map((topic) => t(`smartEntry.catchUp.label.${topic}`).toLowerCase());
  let next;
  if (plan.ask.length === 0) next = t("smartEntry.catchUp.allSet", { name: petName });
  else if (labels.length === 0) next = t("smartEntry.catchUp.overdueOnly", { count: plan.overdue.length });
  else {
    const list = labels.length <= 3 ? labels.join(", ") : t("smartEntry.catchUp.andMore", { first: labels.slice(0, 3).join(", "), count: labels.length - 3 });
    next = t(plan.known.length ? "smartEntry.catchUp.missing" : "smartEntry.catchUp.askFew", { list, count: plan.ask.length });
  }
  return { greeting, next };
}

export default function GuidedIntro({ person, pet, ownerName, joined, plan, speak, locale, addRoutine }) {
  const { t } = useTranslation();
  const petName = pet?.name || "";
  const { greeting, next } = introSentences(t, { person, petName, ownerName, joined, plan });
  const [reminders, setReminders] = useState({}); // topic → "saving" | "done" | "failed"

  const sound = useRef(null);
  const spoke = useRef(false);
  useEffect(() => {
    if (!speak || spoke.current) return undefined;
    spoke.current = true;
    let cancelled = false;
    fetchQuestionAudio({ text: `${greeting} ${next}`, locale }).then((bytes) => {
      if (!cancelled && bytes) playQuestion(bytes, sound);
    });
    return () => {
      cancelled = true;
      stopQuestion(sound);
    };
    // Read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speak]);

  const remind = async ({ topic, due }) => {
    if (reminders[topic] === "saving" || reminders[topic] === "done") return;
    setReminders((r) => ({ ...r, [topic]: "saving" }));
    try {
      await addRoutine(reminderRoutine(pet.id, topic, due, t(`smartEntry.catchUp.label.${topic}`)));
      setReminders((r) => ({ ...r, [topic]: "done" }));
    } catch {
      setReminders((r) => ({ ...r, [topic]: "failed" }));
    }
  };

  return (
    <View
      testID="quick-add-guided-intro"
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1.5,
        borderColor: COLORS.coral,
        padding: SPACING.lg,
        gap: SPACING.sm,
      }}
    >
      <Text accessibilityRole="header" style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>
        {greeting}
      </Text>
      {plan.known.map(({ topic, facts }) => (
        <Text key={topic} testID={`quick-add-known-${topic}`} style={[TYPE.subhead, { color: COLORS.warmBrown }]}>
          {`• ${knownLine(t, topic, facts)}`}
        </Text>
      ))}
      {plan.remind.map(({ topic, due }) => {
        const state = reminders[topic];
        return (
          <View key={`remind-${topic}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm, flexWrap: "wrap" }}>
            <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, flexShrink: 1 }]}>
              {t("smartEntry.catchUp.remindAsk", { what: t(`smartEntry.catchUp.label.${topic}`), date: formatDisplayDate(due) })}
            </Text>
            {state === "done" ? (
              <View testID={`quick-add-remind-done-${topic}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Check size={16} color={COLORS.coral} />
                <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "700" }]}>{t("smartEntry.catchUp.remindDone")}</Text>
              </View>
            ) : (
              <TouchableOpacity
                testID={`quick-add-remind-${topic}`}
                accessibilityRole="button"
                accessibilityState={{ busy: state === "saving" }}
                disabled={state === "saving"}
                onPress={() => remind({ topic, due })}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minHeight: 44,
                  paddingHorizontal: SPACING.md,
                  borderRadius: RADIUS.chip,
                  borderWidth: 1.5,
                  borderColor: COLORS.coral,
                }}
              >
                {state === "saving" ? <ActivityIndicator size="small" color={COLORS.coral} /> : <Bell size={16} color={COLORS.coral} />}
                <Text style={[TYPE.subhead, { color: COLORS.coral, fontWeight: "800" }]}>
                  {state === "failed" ? t("smartEntry.catchUp.remindRetry") : t("smartEntry.catchUp.remindMe")}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        );
      })}
      <Text testID="quick-add-guided-next-up" style={[TYPE.body, { color: COLORS.warmBrown }]}>
        {next}
      </Text>
    </View>
  );
}
