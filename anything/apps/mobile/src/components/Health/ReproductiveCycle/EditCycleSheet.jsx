// Historia clínica → Ciclo estral → "Editar": one quick, single-purpose correction — pick a phase
// date a vet confirmed, fix the start date, or mark the heat over. Manual only, never from Voz
// (Tats, Dec 2026: history edits must stay manual-only; folding "everything" in here would make a
// big, error-prone editor instead of a 2-minute fix).
import React, { useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";
import { PressableScale } from "@/components/ui";
import DateField from "@/components/DateField";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useUpdateCycle, useDeleteCycle } from "@/hooks/useReproductiveCycle";
import { phasesForSpecies } from "@/utils/reproductiveCycle";
import { getLocalPostDateString } from "@/utils/dateUtils";

export default function EditCycleSheet({ visible, cycle, species, onClose }) {
  const { t } = useTranslation();
  const updateCycle = useUpdateCycle();
  const deleteCycle = useDeleteCycle();
  const [startDate, setStartDate] = useState(cycle?.start_date || getLocalPostDateString());
  const [phaseKey, setPhaseKey] = useState(null);
  const [phaseDate, setPhaseDate] = useState(getLocalPostDateString());
  const [ended, setEnded] = useState(!!cycle?.ended_at);
  const [endedDate, setEndedDate] = useState(cycle?.ended_at || getLocalPostDateString());
  const [saving, setSaving] = useState(false);

  // Re-seed from the cycle each time a different one is opened (the sheet instance is shared).
  React.useEffect(() => {
    if (!cycle) return;
    setStartDate(cycle.start_date || getLocalPostDateString());
    setPhaseKey(null);
    setPhaseDate(getLocalPostDateString());
    setEnded(!!cycle.ended_at);
    setEndedDate(cycle.ended_at || getLocalPostDateString());
  }, [cycle?.id]);

  if (!cycle) return null;
  const phases = phasesForSpecies(species);

  const handleSave = async () => {
    setSaving(true);
    try {
      const patch = {};
      if (startDate !== cycle.start_date) patch.startDate = startDate;
      if (phaseKey) patch.phaseDates = { [phaseKey]: phaseDate };
      patch.endedAt = ended ? endedDate : null;
      await updateCycle.mutateAsync({ cycleId: cycle.id, ...patch });
      onClose();
    } catch {
      // useUpdateCycle already alerts on error
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    try {
      await deleteCycle.mutateAsync(cycle.id);
      onClose();
    } catch {
      // useDeleteCycle already alerts on error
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
          <Text style={[TYPE.title2, { color: COLORS.warmBrown }]}>{t("health.reproductiveCycle.editTitle")}</Text>
          <PressableScale onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")}>
            <X size={22} color={COLORS.mutedBrown} />
          </PressableScale>
        </View>
      )}
      footer={(
        <View style={{ paddingHorizontal: SPACING.lg }}>
          <TouchableOpacity
            onPress={handleSave}
            disabled={saving}
            accessibilityRole="button"
            style={{
              backgroundColor: COLORS.coral,
              borderRadius: RADIUS.pill,
              paddingVertical: SPACING.md,
              alignItems: "center",
              opacity: saving ? 0.6 : 1,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.cream }]}>{t("common.save")}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleDelete}
            disabled={saving}
            accessibilityRole="button"
            style={{ alignItems: "center", marginTop: SPACING.md, opacity: saving ? 0.6 : 1 }}
          >
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>{t("common.delete")}</Text>
          </TouchableOpacity>
        </View>
      )}
    >
      <Text style={[TYPE.overline, { color: COLORS.coral, marginBottom: SPACING.sm }]}>
        {t("health.reproductiveCycle.startDateLabel")}
      </Text>
      <DateField value={startDate} onChange={setStartDate} maximumDate={getLocalPostDateString()} />

      <Text style={[TYPE.overline, { color: COLORS.coral, marginTop: SPACING.lg, marginBottom: SPACING.sm }]}>
        {t("health.reproductiveCycle.confirmPhaseLabel")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm }}>
        {phases.map(({ key }) => {
          const selected = phaseKey === key;
          return (
            <TouchableOpacity
              key={key}
              onPress={() => setPhaseKey(selected ? null : key)}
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
                {t(`health.reproductiveCycle.phase.${key}`)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {phaseKey && (
        <View style={{ marginTop: SPACING.sm }}>
          <DateField value={phaseDate} onChange={setPhaseDate} maximumDate={getLocalPostDateString()} />
        </View>
      )}

      <TouchableOpacity
        onPress={() => setEnded((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ selected: ended }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          marginTop: SPACING.lg,
          paddingVertical: SPACING.sm,
        }}
      >
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 6,
            borderWidth: 1.5,
            borderColor: ended ? COLORS.coral : MATERIALS.hairline,
            backgroundColor: ended ? COLORS.coral : "transparent",
            marginRight: SPACING.sm,
          }}
        />
        <Text style={[TYPE.footnote, { color: COLORS.warmBrown, fontWeight: "700" }]}>
          {t("health.reproductiveCycle.markEndedLabel")}
        </Text>
      </TouchableOpacity>
      {ended && <DateField value={endedDate} onChange={setEndedDate} maximumDate={getLocalPostDateString()} />}
    </KeyboardSafeSheet>
  );
}
