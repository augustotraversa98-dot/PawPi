// ActiveCycleChip — pet-profile header, own pet only. "On at a glance" (Tats): lights up only during
// an active heat, with the current phase; renders nothing otherwise (no fake/mock data, no empty chip).
// Mirrors StreakChip's compact pill. Takes the viewed pet explicitly: pet-profile can show any of the
// owner's pets, not just the app's globally "current" one, so useCycleEligibility() (current-pet only)
// would check the wrong pet here.
import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { useReproductiveCycles, useCycleEligibilityFor } from "@/hooks/useReproductiveCycle";
import { currentPhase } from "@/utils/reproductiveCycle";
import { normalizeSpecies } from "@/constants/species";
import { COLORS } from "@/constants/theme";

export default function ActiveCycleChip({ pet, style }) {
  const { t } = useTranslation();
  const cycleEligible = useCycleEligibilityFor(pet);
  const { data: cycles = [] } = useReproductiveCycles(cycleEligible ? pet?.id : null);

  if (!cycleEligible || cycles.length === 0) return null;
  const active = cycles.find((c) => !c.ended_at);
  if (!active) return null;
  const phase = currentPhase(active, normalizeSpecies(pet?.species));
  if (!phase) return null;

  return (
    <View style={[styles.chip, style]} accessibilityRole="text">
      <Text style={styles.text}>{t(`health.reproductiveCycle.phase.${phase.key}`)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.peach,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  text: { fontSize: 13, fontWeight: "800", color: COLORS.warmBrown },
});
