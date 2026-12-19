// Historia clínica → Ciclo estral → "+ Nota": a running note thread on one cycle (own action from
// the single-purpose Edit sheet — adding a note isn't a correction). Manual only; Voz can add a note
// when LOGGING a new cycle, but never appends to an already-logged one from here.
import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity } from "react-native";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { PressableScale } from "@/components/ui";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useAddCycleNote } from "@/hooks/useReproductiveCycle";

export default function AddCycleNoteSheet({ visible, cycle, onClose }) {
  const { t } = useTranslation();
  const addNote = useAddCycleNote();
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  if (!cycle) return null;

  const handleSave = async () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await addNote.mutateAsync({ cycleId: cycle.id, body: trimmed });
      setBody("");
      onClose();
    } catch {
      // useAddCycleNote already alerts on error
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      variant="sheet"
      fit
      backgroundColor={MATERIALS.surface}
      contentContainerStyle={{ paddingHorizontal: SPACING.lg, paddingBottom: SPACING.md }}
      header={(
        <View style={{ paddingHorizontal: SPACING.lg, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>{t("health.reproductiveCycle.addNoteTitle")}</Text>
          <PressableScale onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")}>
            <X size={22} color={COLORS.mutedBrown} />
          </PressableScale>
        </View>
      )}
      footer={(
        <View style={{ paddingHorizontal: SPACING.lg }}>
          <TouchableOpacity
            onPress={handleSave}
            disabled={saving || !body.trim()}
            accessibilityRole="button"
            style={{
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.pill,
              paddingVertical: SPACING.md,
              alignItems: "center",
              opacity: saving || !body.trim() ? 0.6 : 1,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.cream }]}>{t("common.save")}</Text>
          </TouchableOpacity>
        </View>
      )}
    >
      <TextInput
        accessibilityLabel={t("health.reproductiveCycle.noteLabel")}
        value={body}
        onChangeText={setBody}
        placeholder={t("health.reproductiveCycle.notePlaceholder")}
        placeholderTextColor={COLORS.mutedBrown}
        multiline
        autoFocus
        style={[
          TYPE.footnote,
          {
            color: COLORS.warmBrown,
            backgroundColor: MATERIALS.surfaceSunken,
            borderRadius: RADIUS.card,
            borderWidth: 1,
            borderColor: MATERIALS.hairline,
            padding: SPACING.md,
            minHeight: 80,
          },
        ]}
      />
    </KeyboardSafeSheet>
  );
}
