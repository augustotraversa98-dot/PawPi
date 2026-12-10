import { COLORS } from "@/constants/theme";
import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
} from "react-native";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { formatLocalTime } from "@/utils/localeDateTime";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sage: COLORS.sage,
  sand: COLORS.sand,
};

export default function MedicalCareIssueModal({
  visible,
  reminder,
  onClose,
  onSubmit,
  // "Add a note" on a dose already logged (Health > Today "Done today", or a med row in the bell): the dose was given, so
  // only the reaction and the note are asked, and a note alone is enough to save.
  followUp = false,
  // Edit / delete a note already saved on the dose (TestFlight build 43: notes could only pile up). Each saved note carries the
  // log id it lives on; without these handlers (or an id) the saved notes are read-only.
  onEditNote,
  onDeleteNote,
}) {
  const { t } = useTranslation();
  const [givenAnswer, setGivenAnswer] = useState("yes");
  const [reactionAnswer, setReactionAnswer] = useState("no");
  const [notes, setNotes] = useState("");
  // R3-5-06: a double tap on Save posted the issue twice (two medical-care logs). One save at a time.
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  // The saved note being edited (null: the form adds a new note).
  const [editingNote, setEditingNote] = useState(null);

  useEffect(() => {
    if (visible) {
      setGivenAnswer("yes");
      setReactionAnswer(editingNote?.reaction === "yes" ? "yes" : "no");
      setNotes(editingNote?.text ?? "");
    }
  }, [visible, editingNote]);
  useEffect(() => {
    if (!visible) setEditingNote(null);
  }, [visible]);
  // Android Back / X on a filled form asks before throwing it away (R2-F-11).
  const isDirty = useFormBaseline(
    { givenAnswer, reactionAnswer, notes },
    { visible, resetKeys: [editingNote?.id ?? null] },
  );

  if (!reminder) return null;

  // "Add a note" on a dose: the notes already saved for it, so the person sees "Todo ok" was kept (1.0.7 TestFlight).
  const savedNotes = followUp && Array.isArray(reminder.savedNotes)
    ? reminder.savedNotes.filter((n) => n && (n.text?.trim() || n.reaction === "yes"))
    : [];

  const canManage = (note) => followUp && note?.id != null && !!onEditNote && !!onDeleteNote;

  // A follow-up note needs something to say: a reaction, or text. An edit needs a change.
  const unchanged =
    !!editingNote &&
    notes.trim() === (editingNote.text ?? "").trim() &&
    reactionAnswer === (editingNote.reaction === "yes" ? "yes" : "no");
  const canSave = !followUp || ((reactionAnswer === "yes" || notes.trim().length > 0) && !unchanged);

  const runOnce = async (fn) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      await fn();
    } catch {
      // The screen that saves (HealthToday) reports the failure; the sheet stays open to retry.
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const confirmDelete = (note) => {
    Alert.alert(
      t("routinesUi.medicalCareIssue.deleteNoteTitle"),
      note.text?.trim() ? `"${note.text.trim()}"` : t("routinesUi.medicalCareIssue.deleteNoteBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("routinesUi.medicalCareIssue.deleteNote"),
          style: "destructive",
          onPress: () =>
            runOnce(async () => {
              await onDeleteNote(note);
              if (editingNote?.id === note.id) setEditingNote(null);
            }),
        },
      ],
    );
  };

  const handleSubmit = async () => {
    if (inFlight.current || !canSave) return;
    if (editingNote) {
      await runOnce(async () => {
        await onEditNote(editingNote, { notes, reaction: reactionAnswer });
        setEditingNote(null);
      });
      return;
    }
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
                  ? t(editingNote ? "routinesUi.medicalCareIssue.editNoteTitle" : "routinesUi.medicalCareIssue.followUpTitle")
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

      {followUp && savedNotes.length > 0 ? (
        <View testID="medical-care-saved-notes" style={{ marginBottom: 20 }}>
          <Label>{t("routinesUi.medicalCareIssue.savedNotesTitle")}</Label>
          {savedNotes.map((note, i) => {
            const time = note.at ? formatLocalTime(note.at, { hour: "2-digit", minute: "2-digit" }) : "";
            const text = note.text?.trim() || t("routinesUi.medicalCareIssue.savedNoText");
            const isEditing = editingNote != null && editingNote.id === note.id;
            return (
              <View
                key={`${note.id ?? note.at ?? ""}-${i}`}
                testID={`medical-care-saved-note-${i}`}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 8,
                  borderWidth: isEditing ? 1.5 : 1,
                  borderColor: isEditing ? C.terracotta : C.peach,
                }}
              >
                {time || note.reaction === "yes" ? (
                  <Text style={{ fontSize: 12, color: C.mutedBrown, marginBottom: 2 }}>
                    {[time, note.reaction === "yes" ? t("routinesUi.medicalCareIssue.savedReaction") : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                ) : null}
                <Text style={{ fontSize: 14, color: C.warmBrown }}>{text}</Text>
                {canManage(note) ? (
                  <View style={{ flexDirection: "row", gap: 16, marginTop: 8 }}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t("routinesUi.medicalCareIssue.editNoteA11y", { note: text })}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      disabled={saving}
                      onPress={() => setEditingNote(isEditing ? null : note)}
                    >
                      <Text style={{ fontSize: 13, fontWeight: "700", color: C.terracotta }}>
                        {isEditing ? t("routinesUi.medicalCareIssue.cancelEdit") : t("routinesUi.medicalCareIssue.editNote")}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t("routinesUi.medicalCareIssue.deleteNoteA11y", { note: text })}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      disabled={saving}
                      onPress={() => confirmDelete(note)}
                    >
                      <Text style={{ fontSize: 13, fontWeight: "700", color: C.mutedBrown }}>
                        {t("routinesUi.medicalCareIssue.deleteNote")}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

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

      <Label>{t("health.reminders.medicalCareIssue.reactionLabel")}</Label>
      <ChoiceGroup
        options={[
          { value: "no", label: t("routinesUi.medicalCareIssue.no") },
          { value: "yes", label: t("routinesUi.medicalCareIssue.yes") },
        ]}
        value={reactionAnswer}
        onChange={setReactionAnswer}
      />

      <Label>{t("health.reminders.medicalCareIssue.notesLabel")}</Label>
      <TextInput
        accessibilityLabel={t("health.reminders.medicalCareIssue.notesLabel")}
        value={notes}
        onChangeText={setNotes}
        placeholder={
          savedNotes.length > 0 && !editingNote
            ? t("routinesUi.medicalCareIssue.followUpPlaceholder")
            : t("health.reminders.medicalCareIssue.notesPlaceholder")
        }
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
            ? t(editingNote ? "routinesUi.medicalCareIssue.saveChanges" : "routinesUi.medicalCareIssue.saveNote")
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
