import React, { useState } from "react";
import { View, Text, TouchableOpacity, Modal, ScrollView, ActivityIndicator } from "react-native";
import { useTranslation } from "react-i18next";
import { ChevronRight, X } from "lucide-react-native";
import { COLORS } from "@/constants/theme";
import { useRoutineMeds, useRoutineMedLogs, usePetDismissals } from "@/hooks/useRoutineMeds";
import { buildDoseHistory } from "@/utils/doseHistory";
import { formatLocalDate, formatLocalTime } from "@/utils/localeDateTime";
import LoggedByLine from "@/components/Health/LoggedByLine";
import { usePageSheetTopInset, useSafeInsetsOrZero } from "@/hooks/useSheetInsets";

// Routine meds in the medical record: Medicación y cuidados (Medications tab) and the Vet Record Medications tab
// both list the meds the owner set up as routines (ibuprofen, amoxicillin, flea & tick…), next to the ones added
// by hand. Tapping one opens its full dose history: each dose's date, given / skipped / something off, and its notes.
// Everything is read from the routine and the existing dose logs (utils/doseHistory.js); nothing is copied.

const C = {
  card: COLORS.card,
  sand: COLORS.sand,
  peach: COLORS.peach,
  mutedBrown: COLORS.mutedBrown,
  warmBrown: COLORS.warmBrown,
  coral: COLORS.coral,
  terracotta: COLORS.terracotta,
  sage: COLORS.sage,
};

const TYPE_ICON = {
  medication: "💊",
  flea_tick: "🛡️",
  deworming: "🪱",
  heartworm: "🫀",
  supplement: "🧪",
  other: "📋",
};
const TYPE_LABEL_KEY = {
  medication: "medication",
  flea_tick: "fleaTick",
  deworming: "deworming",
  heartworm: "heartworm",
  supplement: "supplement",
  other: "other",
};
const STATUS_COLOR = {
  given: COLORS.sage,
  completed: COLORS.sage,
  issue_reported: COLORS.coral,
  skipped: COLORS.mutedBrown,
  note_only: COLORS.terracotta,
};

const typeLabel = (t, type) => t(`routinesUi.medicalCare.type.${TYPE_LABEL_KEY[type] || "other"}`);

function RoutineMedRow({ item, petId, dismissals, onOpen }) {
  const { t } = useTranslation();
  const logsQ = useRoutineMedLogs(petId, item);
  const history = buildDoseHistory(logsQ.data, dismissals, item);
  const sub = [item.dose, typeLabel(t, item.type)].filter(Boolean).join(" · ");
  const { given, skipped, issues } = history.counts;
  return (
    <TouchableOpacity
      testID={`routine-med-${item.key}`}
      onPress={() => onOpen(item)}
      accessibilityRole="button"
      accessibilityLabel={t("health.routineMeds.openA11y", { name: item.name })}
      style={{
        backgroundColor: C.card,
        borderRadius: 12,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: C.peach,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        opacity: item.active ? 1 : 0.75,
      }}
    >
      <Text style={{ fontSize: 22 }} numberOfLines={1}>{TYPE_ICON[item.type] || TYPE_ICON.other}</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: "800", color: C.warmBrown }}>
          {item.name}
          {item.active ? "" : ` · ${t("health.routineMeds.paused")}`}
        </Text>
        {sub ? <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>{sub}</Text> : null}
        <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 4 }}>
          {history.lastGivenAt
            ? `${t("health.routineMeds.lastGiven", { date: formatLocalDate(history.lastGivenAt) })} · ${t(
                "health.routineMeds.countsLine",
                { given, skipped },
              )}`
            : logsQ.isLoading
              ? " "
              : t("health.routineMeds.noDosesYet")}
        </Text>
        {issues > 0 ? (
          <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700", marginTop: 2 }}>
            {t("health.routineMeds.issuesCount", { count: issues })}
          </Text>
        ) : null}
      </View>
      <ChevronRight size={18} color={C.mutedBrown} />
    </TouchableOpacity>
  );
}

export function DoseHistorySheet({ item, petId, dismissals, onClose }) {
  const { t } = useTranslation();
  const sheetTop = usePageSheetTopInset();
  const insets = useSafeInsetsOrZero();
  const logsQ = useRoutineMedLogs(petId, item);
  const history = buildDoseHistory(logsQ.data, dismissals, item || {});

  return (
    <Modal visible={!!item} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: COLORS.cream, paddingTop: sheetTop }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            padding: 20,
            borderBottomWidth: 1,
            borderBottomColor: C.peach,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: "700", color: C.terracotta }}>
              {t("health.routineMeds.historyTitle")}
            </Text>
            <Text style={{ fontSize: 20, fontWeight: "800", color: C.warmBrown }}>{item?.name}</Text>
            {item ? (
              <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>
                {[item.dose, typeLabel(t, item.type)].filter(Boolean).join(" · ")}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")}>
            <X size={24} color={C.warmBrown} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 + insets.bottom }}>
          {logsQ.isLoading ? (
            <ActivityIndicator color={C.coral} style={{ marginTop: 30 }} />
          ) : logsQ.isError ? (
            <Text style={{ fontSize: 14, color: C.mutedBrown, textAlign: "center", paddingVertical: 30 }}>
              {t("health.routineMeds.loadError")}
            </Text>
          ) : history.entries.length === 0 ? (
            <Text style={{ fontSize: 14, color: C.mutedBrown, textAlign: "center", paddingVertical: 30 }}>
              {t("health.routineMeds.emptyHistory")}
            </Text>
          ) : (
            <>
              <Text style={{ fontSize: 13, color: C.mutedBrown, marginBottom: 12 }}>
                {t("health.routineMeds.countsLine", history.counts)}
                {history.counts.issues > 0
                  ? ` · ${t("health.routineMeds.issuesCount", { count: history.counts.issues })}`
                  : ""}
              </Text>
              {history.entries.map((entry) => (
                <View
                  key={entry.key}
                  testID={`dose-entry-${entry.key}`}
                  style={{
                    backgroundColor: C.card,
                    borderRadius: 12,
                    padding: 14,
                    marginBottom: 10,
                    borderWidth: 1,
                    borderColor: C.peach,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                      {entry.status === "skipped"
                        ? formatLocalDate(entry.at)
                        : `${formatLocalDate(entry.at)} · ${formatLocalTime(entry.at)}`}
                    </Text>
                    <View
                      style={{
                        backgroundColor: (STATUS_COLOR[entry.status] || C.mutedBrown) + "20",
                        borderRadius: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "700", color: STATUS_COLOR[entry.status] || C.mutedBrown }}>
                        {t(`health.routineMeds.status.${entry.status}`)}
                      </Text>
                    </View>
                  </View>
                  {entry.dose ? (
                    <Text style={{ fontSize: 12, color: C.mutedBrown, marginTop: 4 }}>{entry.dose}</Text>
                  ) : null}
                  <LoggedByLine name={entry.loggedBy} />
                  {entry.notes.map((note, i) =>
                    note.text || note.reaction === "yes" ? (
                      <View key={note.id ?? `n${i}`} style={{ marginTop: 6 }}>
                        {note.text ? (
                          <Text style={{ fontSize: 13, color: C.warmBrown }}>
                            {t("health.routineMeds.noteLabel", { text: note.text })}
                          </Text>
                        ) : null}
                        {note.reaction === "yes" ? (
                          <Text style={{ fontSize: 12, color: C.coral, fontWeight: "700" }}>
                            {t("health.routineMeds.reaction")}
                          </Text>
                        ) : null}
                      </View>
                    ) : null,
                  )}
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

export default function RoutineMedsSection({ petId, style }) {
  const { t } = useTranslation();
  const itemsQ = useRoutineMeds(petId);
  const items = itemsQ.data || [];
  const dismissalsQ = usePetDismissals(petId, items.length > 0);
  const dismissals = dismissalsQ.data || [];
  const [open, setOpen] = useState(null);

  if (!items.length) return null;
  return (
    <View style={style} testID="routine-meds-section">
      <Text style={{ fontSize: 13, fontWeight: "800", color: C.terracotta, marginBottom: 2 }}>
        {t("health.routineMeds.sectionTitle")}
      </Text>
      <Text style={{ fontSize: 12, color: C.mutedBrown, marginBottom: 10 }}>
        {t("health.routineMeds.sectionHint")}
      </Text>
      {items.map((item) => (
        <RoutineMedRow key={item.key} item={item} petId={petId} dismissals={dismissals} onOpen={setOpen} />
      ))}
      {open ? (
        <DoseHistorySheet item={open} petId={petId} dismissals={dismissals} onClose={() => setOpen(null)} />
      ) : null}
    </View>
  );
}
