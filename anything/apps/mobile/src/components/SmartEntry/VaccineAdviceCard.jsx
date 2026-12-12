import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { useTranslation } from "react-i18next";
import { ClipboardList, Search, Volume2 } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { normalizeSpecies } from "@/constants/species";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import { fetchKnownTopics, fetchQuestionAudio } from "@/utils/smartEntry/api";
import { playQuestion, stopQuestion } from "@/utils/smartEntry/playAudio";
import { shiftDay } from "@/utils/smartEntry/review";
import { HEALTH_CHECKLIST } from "@/data/onboardingHealthChecklist";
import NearbyVetSlots from "./NearbyVetSlots";

// "¿Qué vacunas necesita?": Claude read the sentence as a vaccine question, so Quick add answers from the Argentina checklist
// (data/onboardingHealthChecklist.js: only rabies is required by law, the core combo is recommended) and what is on the pet's
// file, always ending with "confirm with your vet". Two ways on, both on the first frame: find a vet with a free slot, or
// fill in the vaccines it already has. Read aloud once after a spoken take, when the server can speak.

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

// Checklist id → the known-topics key (/api/smart-entry/known) that says what is on file.
const VACCINES = [
  { id: "rabies", topic: "rabies" },
  { id: "core_combo", topic: "core_vaccine" },
];

/** Where one vaccine stands: missing | overdue (since) | due (on) | unknown_date. */
export function vaccineStatus(facts, months, today) {
  if (!facts?.known) return { state: "missing" };
  const due = facts.due || (facts.last ? shiftDay(facts.last, months, 0) : null);
  if (!due) return { state: "unknown_date" };
  return due < today ? { state: "overdue", date: due } : { state: "due", date: due };
}

/** The whole answer, as one paragraph (shown and read aloud). known: null while it is still loading. */
export function vaccineAdvice(t, { name, species, known, today }) {
  const key = normalizeSpecies(species);
  if (key !== "dog" && key !== "cat") return `${t("smartEntry.vaccines.otherSpecies", { name })} ${t("smartEntry.vaccines.askVet", { name })}`;
  const cat = key === "cat";
  const parts = [t(cat ? "smartEntry.vaccines.rulesCat" : "smartEntry.vaccines.rules")];
  if (known) {
    for (const { id, topic } of VACCINES) {
      const item = HEALTH_CHECKLIST.find((i) => i.id === id);
      const status = vaccineStatus(known[topic], item?.months ?? 12, today);
      const label = t(`smartEntry.vaccines.label.${id}${cat && id === "core_combo" ? "_cat" : ""}`);
      parts.push(t(`smartEntry.vaccines.status.${status.state}`, { label, name, date: status.date ? formatDisplayDate(status.date) : "" }));
    }
  }
  parts.push(t("smartEntry.vaccines.askVet", { name }));
  return parts.join(" ");
}

export default function VaccineAdviceCard({ pet, today, locale, info, speakAloud, onFindVet, onFillIn, onOpenVet }) {
  const { t } = useTranslation();
  const [known, setKnown] = useState(undefined); // undefined while reading the pet's file, null when it could not be read

  useEffect(() => {
    if (pet?.id == null) {
      setKnown(null);
      return undefined;
    }
    let alive = true;
    fetchKnownTopics({ petId: pet.id, today })
      .then((topics) => alive && setKnown(topics || null))
      .catch(() => alive && setKnown(null));
    return () => {
      alive = false;
    };
  }, [pet?.id, today]);

  const text = vaccineAdvice(t, { name: pet?.name || "", species: pet?.species, known: known || null, today });

  const sound = useRef(null);
  const spoke = useRef(false);
  useEffect(() => {
    if (!speakAloud || !info?.speak || known === undefined || spoke.current) return;
    spoke.current = true;
    fetchQuestionAudio({ text, locale, petId: pet?.id }).then((bytes) => {
      if (bytes) playQuestion(bytes, sound);
    });
  }, [speakAloud, info?.speak, known, text, locale, pet?.id]);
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
      testID="quick-add-vaccines"
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: MATERIALS.surface, borderRadius: RADIUS.card, borderWidth: 1.5, borderColor: COLORS.coral, padding: SPACING.lg, gap: SPACING.md }}
    >
      <View style={{ flexDirection: "row", gap: SPACING.sm }}>
        {speakAloud && info?.speak && <Volume2 size={18} color={COLORS.coral} />}
        <Text testID="quick-add-vaccines-text" style={[TYPE.body, { flex: 1, color: COLORS.warmBrown }]}>
          {text}
        </Text>
      </View>
      {option("quick-add-vaccines-find-vet", Search, t("smartEntry.vaccines.findVet"), onFindVet)}
      {option("quick-add-vaccines-fill-in", ClipboardList, t("smartEntry.vaccines.fillIn", { name: pet?.name || "" }), onFillIn)}
      {!!onOpenVet && (
        <NearbyVetSlots
          today={today}
          onOpenVet={(vet) => {
            stopQuestion(sound);
            onOpenVet(vet);
          }}
        />
      )}
    </View>
  );
}
