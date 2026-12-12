import React, { useEffect, useRef, useState } from "react";
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePageSheetTopInset } from "@/hooks/useSheetInsets";
import { useTranslation } from "react-i18next";
import { X, Plus } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import DateField from "@/components/DateField";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { friendlyErrorMessage } from "@/utils/appAlert";
import { keyboardFirstBack } from "@/utils/keyboardFirstBack";

// Owner adds a dated entry to the append-only clinical history log (ticket 2.42).
// Owner-authored entries omit vetName → labelled "You". Vets append their own via
// the provider clinical route; neither side can edit/delete older entries (RLS).
// `note` (optional): one of the owner's or family's own entries to correct in place (PATCH). Who edited it and when is
// recorded by the server (0176); a vet's note is never offered here.
export function AddVetNoteModal({ visible, onClose, petId, onSaved, note: editing = null }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // iOS pageSheets already start below the status bar; only Android (full-screen, edge-to-edge) needs it.
  const sheetTop = usePageSheetTopInset();
  const [noteDate, setNoteDate] = useState(getLocalPostDateString());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const isEdit = !!editing?.id;
  const startDate = isEdit && editing.note_date ? String(editing.note_date).slice(0, 10) : null;
  const startNote = isEdit ? editing.note || "" : "";
  // Start from the entry being corrected each time the sheet opens on one.
  useEffect(() => {
    if (!visible) return;
    if (isEdit) {
      setNoteDate(startDate || getLocalPostDateString());
      setNote(startNote);
    }
  }, [visible, isEdit, startDate, startNote]);

  const reset = () => {
    setNoteDate(getLocalPostDateString());
    setNote("");
  };
  const close = () => {
    reset();
    onClose?.();
  };
  // Back / X on a typed entry asks before discarding it (same guard as AddVetRecordModal, #951).
  const requestClose = () => {
    if (saving) return;
    if (!note.trim() || (isEdit && note.trim() === startNote.trim() && noteDate === startDate)) {
      close();
      return;
    }
    Alert.alert(
      t("health.vetRecord.discardTitle"),
      t("health.vetRecord.discardBody"),
      [
        { text: t("health.vetRecord.keepEditing"), style: "cancel" },
        { text: t("health.vetRecord.discardConfirm"), style: "destructive", onPress: close },
      ],
    );
  };

  const canSave = note.trim().length > 0 && !!noteDate && !saving;
  // A ref, not just `saving` state: two taps in the same frame both see saving=false.
  const savingRef = useRef(false);

  const handleSave = async () => {
    if (!canSave || (!petId && !isEdit) || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await fetch("/api/vet-record/notes", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit ? { id: editing.id, noteDate, note: note.trim() } : { petId, noteDate, note: note.trim() },
        ),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.error || "Could not save entry");
      }
      onSaved?.();
      close();
    } catch (error) {
      Alert.alert(t("health.addNote.errorTitle"), friendlyErrorMessage(error, "health.addNote.errorBody"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={keyboardFirstBack(requestClose)}
    >
      <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
        <View
          style={{
            paddingTop: sheetTop + 6,
            paddingHorizontal: 20,
            paddingBottom: 14,
            backgroundColor: MATERIALS.surface,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottomWidth: 1,
            borderBottomColor: MATERIALS.hairline,
          }}
        >
          <TouchableOpacity
            testID="add-note-close"
            onPress={requestClose}
            accessibilityRole="button"
            accessibilityLabel={t("health.addNote.close")}
            hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
          >
            <X size={22} color={COLORS.mutedBrown} />
          </TouchableOpacity>
          <Text style={[TYPE.headline, { fontWeight: "800", color: COLORS.warmBrown }]}>
            {t(isEdit ? "health.addNote.editTitle" : "health.addNote.title")}
          </Text>
          <View style={{ width: 22 }} />
        </View>

        <KeyboardAwareScrollView
          inPageSheet
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 20, paddingBottom: 60 + insets.bottom }}
        >
          <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.mutedBrown, marginBottom: 8 }}>
            {t("health.addNote.date")}
          </Text>
          <DateField
            value={noteDate}
            onChange={setNoteDate}
            maximumDate={new Date()}
            fieldStyle={{
              backgroundColor: "#FFF",
              borderRadius: 14,
              padding: 14,
              borderWidth: 2,
              borderColor: noteDate ? COLORS.coral : MATERIALS.hairline,
            }}
          />

          <Text style={{ fontSize: 13, fontWeight: "700", color: COLORS.mutedBrown, marginTop: 20, marginBottom: 8 }}>
            {t("health.addNote.note")}
          </Text>
          <TextInput
            accessibilityLabel={t("health.addNote.note")}
            value={note}
            onChangeText={setNote}
            placeholder={t("health.addNote.notePlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            multiline
            style={{
              backgroundColor: "#FFF",
              borderRadius: 14,
              padding: 14,
              fontSize: 15,
              color: COLORS.warmBrown,
              minHeight: 120,
              textAlignVertical: "top",
              borderWidth: 2,
              borderColor: note ? COLORS.coral : MATERIALS.hairline,
            }}
          />

          <Text style={[TYPE.caption, { fontWeight: "500", letterSpacing: 0, color: COLORS.mutedBrown, marginTop: SPACING.md, lineHeight: 16 }]}>
            {t("health.addNote.footer")}
          </Text>

          <PressableScale
            onPress={handleSave}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityLabel={t(isEdit ? "health.addNote.saveChanges" : "health.addNote.addEntry")}
            accessibilityState={{ disabled: !canSave, busy: saving }}
            style={{
              marginTop: SPACING.xxl,
              backgroundColor: canSave ? COLORS.coral : MATERIALS.surfaceSunken,
              borderRadius: RADIUS.control,
              height: 54,
              flexDirection: "row",
              justifyContent: "center",
              alignItems: "center",
              gap: SPACING.sm,
            }}
          >
            {saving ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                {!isEdit && <Plus size={18} color={canSave ? "#FFF" : COLORS.mutedBrown} />}
                <Text style={[TYPE.headline, { color: canSave ? "#FFF" : COLORS.mutedBrown, fontWeight: "800" }]}>
                  {t(isEdit ? "health.addNote.saveChanges" : "health.addNote.addEntry")}
                </Text>
              </>
            )}
          </PressableScale>
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}

export default AddVetNoteModal;
