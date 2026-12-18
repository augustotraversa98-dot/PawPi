// LogCycleModal — Registrar → Ciclo estral. One step: when did it start, optional signs, optional
// note (CLAUDE.md "remove friction, always" — no "do you want to log a cycle?" question, the tile tap
// already answered that). Species-aware signs list (dogs bleed, cats don't).
import React, { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, TextInput } from "react-native";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";
import { SheetModal } from "@/components/SheetModal";
import DateField from "@/components/DateField";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useLogCycleStart } from "@/hooks/useReproductiveCycle";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { normalizeSpecies } from "@/constants/species";

const DOG_SIGNS = ["bleeding", "swelling", "clingy", "attractsMales"];
const CAT_SIGNS = ["vocal", "affectionate", "arching", "restless"];

export function LogCycleModal({ visible, onClose }) {
  const { t } = useTranslation();
  const { data: currentPet } = useCurrentPet();
  const logCycle = useLogCycleStart();
  const [startDate, setStartDate] = useState(getLocalPostDateString());
  const [signs, setSigns] = useState([]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const signOptions = normalizeSpecies(currentPet?.species) === "cat" ? CAT_SIGNS : DOG_SIGNS;

  const toggleSign = (sign) => {
    setSigns((prev) => (prev.includes(sign) ? prev.filter((s) => s !== sign) : [...prev, sign]));
  };

  const reset = () => {
    setStartDate(getLocalPostDateString());
    setSigns([]);
    setNote("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await logCycle.mutateAsync({ startDate, signs, note: note.trim() || undefined });
      reset();
      onClose();
    } catch {
      // useLogCycleStart already alerts on error
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetModal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")} />
        <View style={{ backgroundColor: MATERIALS.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: SPACING.lg }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: SPACING.md }}>
            <Text style={[TYPE.title2, { color: COLORS.warmBrown, flexShrink: 1 }]}>
              {t("health.reproductiveCycle.logTitle", { pet: currentPet?.name || t("common.yourPet") })}
            </Text>
            <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")}>
              <X size={22} color={COLORS.mutedBrown} />
            </TouchableOpacity>
          </View>
          <Text style={[TYPE.footnote, { color: COLORS.mutedBrown, marginBottom: SPACING.md }]}>
            {t("health.reproductiveCycle.logSubtitle")}
          </Text>

          <DateField value={startDate} onChange={setStartDate} maximumDate={getLocalPostDateString()} />

          <Text style={[TYPE.overline, { color: COLORS.coral, marginTop: SPACING.lg, marginBottom: SPACING.sm }]}>
            {t("health.reproductiveCycle.signsLabel")}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", gap: SPACING.sm }}>
              {signOptions.map((sign) => {
                const selected = signs.includes(sign);
                return (
                  <TouchableOpacity
                    key={sign}
                    onPress={() => toggleSign(sign)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={{
                      paddingHorizontal: SPACING.md,
                      paddingVertical: SPACING.sm,
                      borderRadius: RADIUS.chip,
                      backgroundColor: selected ? COLORS.peach : MATERIALS.surfaceSunken,
                      borderWidth: 1,
                      borderColor: selected ? COLORS.peach : MATERIALS.hairline,
                    }}
                  >
                    <Text style={[TYPE.footnote, { color: COLORS.warmBrown, fontWeight: "700" }]}>
                      {t(`health.reproductiveCycle.sign.${sign}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <Text style={[TYPE.overline, { color: COLORS.coral, marginTop: SPACING.lg, marginBottom: SPACING.sm }]}>
            {t("health.reproductiveCycle.noteLabel")}
          </Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder={t("health.reproductiveCycle.notePlaceholder")}
            placeholderTextColor={COLORS.mutedBrown}
            multiline
            style={[
              TYPE.footnote,
              {
                color: COLORS.warmBrown,
                backgroundColor: MATERIALS.surfaceSunken,
                borderRadius: RADIUS.card,
                borderWidth: 1,
                borderColor: MATERIALS.hairline,
                padding: SPACING.md,
                minHeight: 44,
              },
            ]}
          />

          <TouchableOpacity
            onPress={handleSave}
            disabled={saving}
            accessibilityRole="button"
            style={{
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.pill,
              paddingVertical: SPACING.md,
              alignItems: "center",
              marginTop: SPACING.lg,
              opacity: saving ? 0.6 : 1,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.cream }]}>{t("common.save")}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SheetModal>
  );
}

export default LogCycleModal;
