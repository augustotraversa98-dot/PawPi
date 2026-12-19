// Historia clínica → "Ciclo estral" sub-tab. Read + a single quick manual correction (Tats: history
// edits stay manual-only, never reachable through Voz). Mirrors the vaccines tab's card shape
// (attribution line, Edit/Delete icons) but each cycle also carries its own running note thread.
import React from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2, Plus, HeartPulse } from "lucide-react-native";
import { COLORS, MATERIALS, SPACING, TYPE } from "@/constants/theme";
import { Card } from "@/components/ui/Card";
import { formatDisplayDate } from "@/utils/canonicalDateTime";
import LoggedByLine from "@/components/Health/LoggedByLine";
import { petT } from "@/utils/speciesCopy";
import { currentPhase } from "@/utils/reproductiveCycle";

// Same shape as HealthVetRecord's own (local, unexported) EmptyState — duplicated rather than
// imported, since that one lives inside the 3000+ line screen component, not as a shared module.
function CyclesEmptyState({ title, description }) {
  return (
    <Card level="none" style={{ padding: SPACING.xxl, marginBottom: SPACING.lg, borderWidth: 1.5, alignItems: "center" }}>
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: MATERIALS.surfaceSunken,
          justifyContent: "center",
          alignItems: "center",
          marginBottom: SPACING.lg,
        }}
      >
        <HeartPulse size={28} color={COLORS.mutedBrown} />
      </View>
      <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginBottom: SPACING.sm, textAlign: "center" }]}>
        {title}
      </Text>
      <Text style={[TYPE.subhead, { color: COLORS.mutedBrown, textAlign: "center", lineHeight: 19 }]}>
        {description}
      </Text>
    </Card>
  );
}

export default function CycleHistorySection({
  species,
  cycles,
  loading,
  onEdit,
  onAddNote,
  onDelete,
  canEdit,
  canDelete,
}) {
  const { t } = useTranslation();

  if (loading) return null;
  if (!cycles || cycles.length === 0) {
    return (
      <CyclesEmptyState
        title={t("health.vetRecord.cyclesEmptyTitle")}
        description={petT(t, species, "health.vetRecord.cyclesEmptyDesc")}
      />
    );
  }

  return (
    <View style={{ marginBottom: 16 }}>
      {cycles.map((cycle) => {
        const phase = currentPhase(cycle, species);
        return (
          <View
            key={cycle.id}
            testID={`cycle-${cycle.id}`}
            style={{
              backgroundColor: MATERIALS.surface,
              borderRadius: 16,
              padding: 16,
              marginBottom: 12,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
            }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: COLORS.warmBrown, marginBottom: 4 }}>
                  {formatDisplayDate(cycle.start_date)}
                </Text>
                <Text style={{ fontSize: 12, color: COLORS.mutedBrown }}>
                  {phase
                    ? t("health.reproductiveCycle.phase." + phase.key)
                    : t("health.vetRecord.cycleEnded")}
                </Text>
              </View>
              <View style={{ flexDirection: "row", gap: 12 }}>
                {canEdit && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t("common.edit")}
                    testID={`edit-cycle-${cycle.id}`}
                    onPress={() => onEdit(cycle)}
                    hitSlop={8}
                  >
                    <Pencil size={16} color={COLORS.mutedBrown} />
                  </TouchableOpacity>
                )}
                {canDelete && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t("common.delete")}
                    testID={`delete-cycle-${cycle.id}`}
                    onPress={() => onDelete(cycle)}
                    hitSlop={8}
                  >
                    <Trash2 size={16} color={COLORS.mutedBrown} />
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {(cycle.notes || []).map((note) => (
              <View key={note.id} style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: MATERIALS.hairline }}>
                <Text style={{ fontSize: 13, color: COLORS.warmBrown }}>{note.body}</Text>
                <LoggedByLine name={note.logged_by_name} />
              </View>
            ))}

            <LoggedByLine name={cycle.logged_by_name} />

            {canEdit && (
              <TouchableOpacity
                accessibilityRole="button"
                testID={`add-cycle-note-${cycle.id}`}
                onPress={() => onAddNote(cycle)}
                style={{ flexDirection: "row", alignItems: "center", marginTop: 10 }}
              >
                <Plus size={14} color={COLORS.coral} />
                <Text style={{ fontSize: 12, color: COLORS.coral, fontWeight: "700", marginLeft: 4 }}>
                  {t("health.vetRecord.addCycleNote")}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        );
      })}
    </View>
  );
}
