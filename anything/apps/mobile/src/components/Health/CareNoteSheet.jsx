// "Agregar nota" on a meal or walk in Health > Today "Done today" (Tats, Dec 2026: "if I want to add a comment on the
// dinner, or on a walk, where can I check on that?"). The same shape as the dose notes (MedicalCareIssueModal, PR #1090):
// the saved note with Editar / Eliminar, a text box, and Guardar. A meal or walk has one note, so "Agregar" writes it and
// "Editar" changes it. Under it, "Notas anteriores": earlier notes on the same meal (or on walks), so they can be found
// again after the day ends.

import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, TextInput, Alert } from "react-native";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import useFormBaseline from "@/hooks/useFormBaseline";
import { COLORS } from "@/constants/theme";
import { formatLocalDate, formatLocalTime } from "@/utils/localeDateTime";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  peach: COLORS.peach,
  terracotta: COLORS.terracotta,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
  sand: COLORS.sand,
};

// Also Registrar > Historial: any log (a stool, a weight…), without the earlier-notes list (history null), with
// "Eliminar registro" (onDeleteEntry) for an entry logged by mistake, and read-only for a caregiver (readOnly).
// Then (build 50): "Editar registro" (onEditEntry) to correct the entry itself, and its "Última edición" line (editedLine).
// Then (Tats, Dec 2026): with onEditEntry, the note moved into that same "Editar registro" sheet, so this sheet only
// shows the saved note (read) instead of its own Editar/Eliminar or add-note box.
export default function CareNoteSheet({
  visible,
  entry,
  title,
  subtitle = null,
  history = [],
  onClose,
  onSave,
  onDelete,
  onDeleteEntry,
  onEditEntry,
  editedLine = null,
  readOnly = false,
}) {
  const { t } = useTranslation();
  const savedNote = entry?.note ?? null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  // A fresh sheet (or a note just saved / deleted): the box is empty to add, or holds the note while editing it.
  useEffect(() => {
    if (!visible) {
      setEditing(false);
      setText("");
    }
  }, [visible]);
  useEffect(() => {
    setText(editing ? (savedNote ?? "") : "");
  }, [editing, savedNote, entry?.key]);

  const isDirty = useFormBaseline(
    { text },
    { visible, resetKeys: [entry?.key ?? null, editing, savedNote] },
  );

  if (!entry) return null;

  // With "Editar registro" (onEditEntry), the note is edited there, not with its own box here.
  const fullEditAvailable = !readOnly && !!onEditEntry;
  // With a note already saved, the box shows only while editing it (one note per meal / walk).
  const showForm = !readOnly && !fullEditAvailable && (!savedNote || editing);
  const trimmed = text.trim();
  const canSave = trimmed.length > 0 && trimmed !== (savedNote ?? "");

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

  const handleSave = () => {
    if (!canSave) return;
    runOnce(async () => {
      await onSave(entry, trimmed);
      setEditing(false);
      setText("");
    });
  };

  const confirmDelete = () => {
    Alert.alert(t("health.careNote.deleteTitle"), `"${savedNote}"`, [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("health.careNote.delete"),
        style: "destructive",
        onPress: () =>
          runOnce(async () => {
            await onDelete(entry);
            setEditing(false);
          }),
      },
    ]);
  };

  const confirmDeleteEntry = () => {
    Alert.alert(
      t("health.careNote.deleteEntryTitle"),
      t("health.careNote.deleteEntryBody", { title }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("health.careNote.deleteEntryConfirm"),
          style: "destructive",
          onPress: () => runOnce(() => onDeleteEntry(entry)),
        },
      ],
    );
  };

  const when = (at) =>
    at
      ? `${formatLocalDate(at, { weekday: "short", day: "numeric", month: "short" })} · ${formatLocalTime(
          at,
          {
            hour: "2-digit",
            minute: "2-digit",
          },
        )}`
      : "";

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
              {t(
                readOnly || fullEditAvailable
                  ? "health.careNote.viewTitle"
                  : editing
                    ? "health.careNote.editTitle"
                    : "health.careNote.title",
              )}
            </Text>
            <Text style={{ fontSize: 13, color: C.mutedBrown }}>
              {[
                title,
                subtitle,
                entry.at
                  ? formatLocalTime(entry.at, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {editedLine ? (
              <Text testID="care-note-edited" style={{ fontSize: 12, color: C.mutedBrown, marginTop: 2 }}>
                {editedLine}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity
            accessibilityLabel={t("common.close")}
            accessibilityRole="button"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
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
      )}
    >
      {savedNote ? (
        <View
          testID="care-note-saved"
          style={{
            backgroundColor: C.card,
            borderRadius: 12,
            padding: 12,
            marginBottom: 20,
            borderWidth: editing ? 1.5 : 1,
            borderColor: editing ? C.terracotta : C.peach,
          }}
        >
          <Text style={{ fontSize: 14, color: C.warmBrown }}>{savedNote}</Text>
          {!readOnly && !fullEditAvailable && onSave && onDelete ? (
            <View style={{ flexDirection: "row", gap: 16, marginTop: 8 }}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t("health.careNote.editA11y", {
                  note: savedNote,
                })}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                disabled={saving}
                onPress={() => setEditing((v) => !v)}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "700",
                    color: C.terracotta,
                  }}
                >
                  {t(
                    editing
                      ? "health.careNote.cancelEdit"
                      : "health.careNote.edit",
                  )}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t("health.careNote.deleteA11y", {
                  note: savedNote,
                })}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                disabled={saving}
                onPress={confirmDelete}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "700",
                    color: C.mutedBrown,
                  }}
                >
                  {t("health.careNote.delete")}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      ) : null}

      {showForm ? (
        <>
          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 12,
            }}
          >
            {t("health.careNote.label")}
          </Text>
          <TextInput
            testID="care-note-input"
            accessibilityLabel={t("health.careNote.label")}
            value={text}
            onChangeText={setText}
            placeholder={t("health.careNote.placeholder")}
            placeholderTextColor={C.mutedBrown}
            multiline
            maxLength={2000}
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
              marginBottom: 16,
            }}
          />
          <TouchableOpacity
            testID="care-note-save"
            onPress={handleSave}
            disabled={saving || !canSave}
            accessibilityRole="button"
            accessibilityState={{ disabled: saving || !canSave, busy: saving }}
            style={{
              opacity: saving || !canSave ? 0.6 : 1,
              backgroundColor: C.terracotta,
              borderRadius: 14,
              paddingVertical: 16,
              alignItems: "center",
              marginBottom: 24,
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: "700", color: "#FFF" }}>
              {t(
                editing
                  ? "health.careNote.saveChanges"
                  : "health.careNote.save",
              )}
            </Text>
          </TouchableOpacity>
        </>
      ) : null}

      {(readOnly || fullEditAvailable) && !savedNote ? (
        <Text style={{ fontSize: 14, color: C.mutedBrown, marginBottom: 20 }}>
          {t("health.careNote.noNote")}
        </Text>
      ) : null}

      {history ? (
        <View testID="care-note-history">
          <Text
            style={{
              fontSize: 15,
              fontWeight: "700",
              color: C.warmBrown,
              marginBottom: 8,
            }}
          >
            {t("health.careNote.historyTitle")}
          </Text>
          {history.length === 0 ? (
            <Text style={{ fontSize: 13, color: C.mutedBrown }}>
              {t("health.careNote.historyEmpty")}
            </Text>
          ) : (
            history.map((h) => (
              <View
                key={h.key}
                testID={`care-note-history-${h.id}`}
                style={{
                  backgroundColor: C.card,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 8,
                  borderWidth: 1,
                  borderColor: C.peach,
                }}
              >
                <Text
                  style={{ fontSize: 12, color: C.mutedBrown, marginBottom: 2 }}
                >
                  {when(h.at)}
                </Text>
                <Text style={{ fontSize: 14, color: C.warmBrown }}>
                  {h.note}
                </Text>
              </View>
            ))
          )}
        </View>
      ) : null}

      {!readOnly && onEditEntry ? (
        <TouchableOpacity
          testID="care-note-edit-entry"
          accessibilityRole="button"
          accessibilityLabel={t("health.logEdit.openA11y", { title })}
          disabled={saving}
          onPress={() => onEditEntry(entry)}
          style={{
            alignItems: "center",
            paddingVertical: 14,
            marginTop: 8,
            borderRadius: 14,
            borderWidth: 1.5,
            borderColor: C.terracotta,
          }}
        >
          <Text style={{ fontSize: 15, fontWeight: "700", color: C.terracotta }}>{t("health.logEdit.open")}</Text>
        </TouchableOpacity>
      ) : null}

      {!readOnly && onDeleteEntry ? (
        <TouchableOpacity
          testID="care-note-delete-entry"
          accessibilityRole="button"
          disabled={saving}
          onPress={confirmDeleteEntry}
          style={{ alignItems: "center", paddingVertical: 12, marginTop: 8 }}
        >
          <Text
            style={{ fontSize: 14, fontWeight: "700", color: COLORS.coral }}
          >
            {t("health.careNote.deleteEntry")}
          </Text>
        </TouchableOpacity>
      ) : null}
    </KeyboardSafeSheet>
  );
}
