import { COLORS } from "@/constants/theme";
import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
} from "react-native";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { formatLocalTime } from "@/utils/localeDateTime";

const C = {
  cream: COLORS.cream,
  card: "#FFFBF7",
  coral: COLORS.coral,
  peach: "#FFE5D9",
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: "#8B7355",
  sage: COLORS.sage,
  sand: "#F5EDE4",
};

export default function MedicalCareIssueModal({
  visible,
  reminder,
  onClose,
  onSubmit,
  // "Add a note" on a dose already logged (Health > Today "Done today", or a med row in the bell): the dose was given, so
  // only the reaction and the note are asked, and a note alone is enough to save.
  followUp = false,
  // The notes already saved on that dose ([{ text, reaction, at }], oldest first): shown above the form so "Todo ok"
  // written earlier is visible and is not typed again.
  savedNotes = [],
}) {
  const { t } = useTranslation();
  const [givenAnswer, setGivenAnswer] = useState("yes");
  const [reactionAnswer, setReactionAnswer] = useState("no");
  const [notes, setNotes] = useState("");
  // R3-5-06: a double tap on Save posted the issue twice (two medical-care logs). One save at a time.
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (visible) {
      setGivenAnswer("yes");
      setReactionAnswer("no");
      setNotes("");
    }
  }, [visible]);
  // Android Back / X on a filled form asks before throwing it away (R2-F-11).
  const isDirty = useFormBaseline(
    { givenAnswer, reactionAnswer, notes },
    { visible },
  );

  if (!reminder) return null;

  const shownNotes = followUp
    ? (savedNotes || []).filter((n) => (n?.text && n.text.trim()) || n?.reaction === "yes")
    : [];

  // A follow-up note needs something to say: a reaction, or text.
  const canSave = !followUp || reactionAnswer === "yes" || notes.trim().length > 0;

  const handleSubmit = async () => {
    if (inFlight.current || !canSave) return;
    inFlight.current = true;
    setSaving(true);
    try {
      await onSubmit({
        reactionOrIssue: {
          given: givenAnswer,
          reaction: reactionAnswer,
        },
        notes,
      });
    } catch {
      // The screen that saves (HealthToday) reports a failed save; the form stays open to retry.
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      isDirty={isDirty}
      variant="sheet"
      fit
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
      header={({ requestClose }) => (
        <>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              padding: 20,
              borderBottomWidth: 1,
              borderBottomColor: C.peach,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "800",
                  color: C.warmBrown,
                  marginBottom: 4,
                }}
              >
                {followUp
                  ? t("routinesUi.medicalCareIssue.followUpTitle")
                  : t("routinesUi.medicalCareIssue.somethingWasOff")}
              </Text>
              <Text style={{ fontSize: 13, color: C.mutedBrown }}>
                {reminder.title}
              </Text>
            </View>
            <TouchableOpacity accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              onPress={requestClose}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: C.sand,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <X size={20} color={C.warmBrown} />
            </TouchableOpacity>
          </View>
        </>
      )}
    >
      <View
        style={{
          backgroundColor: "#FEF3C7",
          borderRadius: 12,
          padding: 14,
          marginBottom: 20,
          borderWidth: 1,
          borderColor: "#FDE68A",
        }}
      >
        <Text
          style={{ fontSize: 13, color: "#92400E", lineHeight: 19 }}
        >
          {t("routinesUi.medicalCareIssue.contactYourVeterinarianIfYou")}
        </Text>
      </View>

      {followUp ? null : (
        <>
          <Label>{t("health.reminders.medicalCareIssue.givenLabel")}</Label>
          <ChoiceGroup
            options={[
              { value: "yes", label: t("routinesUi.medicalCareIssue.yes") },
              { value: "partially", label: t("routinesUi.medicalCareIssue.partially") },
              { value: "no", label: t("routinesUi.medicalCareIssue.no") },
            ]}
            value={givenAnswer}
            onChange={setGivenAnswer}
          />
        </>
      )}

      {shownNotes.length > 0 ? (
        <View testID="medical-care-saved-notes" style={{ marginBottom: 20 }}>
          <Label>{t("health.reminders.medicalCareIssue.savedNotesLabel")}</Label>
          {shownNotes.map((n, i) => {
            const time = n.at ? formatLocalTime(n.at, { hour: "2-digit", minute: "2-digit" }) : "";
            return (
              <View
                key={`${n.at ?? ""}-${i}`}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 12,
                  padding: 12,
                  borderWidth: 1,
                  borderColor: C.peach,
                  marginBottom: 8,
                }}
              >
                {n.text && n.text.trim() ? (
                  <Text style={{ fontSize: 14, color: C.warmBrown }}>{n.text.trim()}</Text>
                ) : null}
                <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: n.text ? 4 : 0 }}>
                  {[n.reaction === "yes" ? t("health.reminders.medicalCareIssue.savedReaction") : null, time]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      <Label>{t("health.reminders.medicalCareIssue.reactionLabel")}</Label>
      <ChoiceGroup
        options={[
          { value: "no", label: t("routinesUi.medicalCareIssue.no") },
          { value: "yes", label: t("routinesUi.medicalCareIssue.yes") },
        ]}
        value={reactionAnswer}
        onChange={setReactionAnswer}
      />

      <Label>
        {shownNotes.length > 0
          ? t("health.reminders.medicalCareIssue.addAnotherNoteLabel")
          : t("health.reminders.medicalCareIssue.notesLabel")}
      </Label>
      <TextInput
        accessibilityLabel={t("health.reminders.medicalCareIssue.notesLabel")}
        value={notes}
        onChangeText={setNotes}
        placeholder={t("health.reminders.medicalCareIssue.notesPlaceholder")}
        placeholderTextColor={C.mutedBrown}
        multiline
        style={{
          backgroundColor: C.card,
          borderRadius: 12,
          padding: 12,
          fontSize: 14,
          color: C.warmBrown,
          borderWidth: 1,
          borderColor: C.peach,
          minHeight: 80,
          textAlignVertical: "top",
          marginBottom: 24,
        }}
      />

      <TouchableOpacity
        testID="medical-care-issue-save"
        onPress={handleSubmit}
        disabled={saving || !canSave}
        accessibilityRole="button"
        accessibilityState={{ disabled: saving || !canSave, busy: saving }}
        style={{
          opacity: saving || !canSave ? 0.6 : 1,
          backgroundColor: C.terracotta,
          borderRadius: 14,
          paddingVertical: 16,
          alignItems: "center",
        }}
      >
        <Text
          style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}
        >
          {followUp
            ? t("routinesUi.medicalCareIssue.saveNote")
            : t("routinesUi.medicalCareIssue.saveIssue")}
        </Text>
      </TouchableOpacity>
    </KeyboardSafeSheet>
  );
}

function Label({ children }) {
  return (
    <Text
      style={{
        fontSize: 15,
        fontWeight: "700",
        color: C.warmBrown,
        marginBottom: 12,
      }}
    >
      {children}
    </Text>
  );
}

function ChoiceGroup({ options, value, onChange }) {
  return (
    <View style={{ flexDirection: "row", gap: 8, marginBottom: 20 }}>
      {options.map((opt) => {
        const selected = value === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(opt.value)}
            style={{
              flex: 1,
              backgroundColor: selected ? C.terracotta : C.card,
              borderRadius: 12,
              paddingVertical: 12,
              alignItems: "center",
              borderWidth: 1.5,
              borderColor: selected ? C.terracotta : C.peach,
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: "700",
                color: selected ? "#FFF" : C.warmBrown,
              }}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}
