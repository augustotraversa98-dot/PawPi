import { normalizeWeightUnit } from "@/utils/weightUnitAlias";
import { COLORS } from "@/constants/theme";
import React, { useState, useMemo, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  ActivityIndicator,
  Share,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import {
  X,
  Share2,
  AlertCircle,
  Stethoscope,
} from "lucide-react-native";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useVetSummary } from "@/hooks/useVetSummary";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { RADIUS } from "@/constants/theme";
import { PressableScale, ErrorState } from "@/components/ui";
import {
  detectHealthFlags,
  buildRecap,
  getDisclaimer,
} from "@/utils/healthInsights";
import { summaryToText, ownerNoteTypeLabel } from "@/utils/vetSummaryText";
import { toDateStr } from "@/utils/wellnessLog";
import { allergySeverityLabel, conditionStatusLabel } from "@/utils/vetRecordLabels";
import KeyboardSafeSheet from "@/components/KeyboardSafeSheet";

const C = {
  cream: COLORS.cream,
  card: COLORS.card,
  coral: COLORS.coral,
  green: "#2E8F62",
  amber: "#B8860B",
  peach: COLORS.peach,
  sand: COLORS.sand,
  warmBrown: COLORS.warmBrown,
  mutedBrown: COLORS.mutedBrown,
};

const RANGES = [
  { key: "7days", labelKey: "health.vetSummary.range7d", days: 7 },
  { key: "30days", labelKey: "health.vetSummary.range30d", days: 30 },
  { key: "90days", labelKey: "health.vetSummary.range90d", days: 90 },
];

// Subtract N days from a YYYY-MM-DD (UTC math on a date-only value is exact).
function minusDays(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
}

function Stat({ label, value }) {
  return (
    <View style={{ width: "33%", paddingRight: 8, marginBottom: 10 }}>
      <Text style={{ fontSize: 22, fontWeight: "900", color: C.warmBrown }}>{value}</Text>
      <Text style={{ fontSize: 12, color: C.mutedBrown }}>{label}</Text>
    </View>
  );
}

export default function VetSummaryModal({ visible, onClose }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { data: currentPet } = useCurrentPet();
  const petId = currentPet?.id;

  const [rangeKey, setRangeKey] = useState("7days");
  const [questions, setQuestions] = useState(["", "", ""]);
  // Return key walks Question 1 -> 2 -> 3 without closing the keyboard.
  const questionRefs = useRef([]);

  const today = getLocalPostDateString();
  const days = RANGES.find((r) => r.key === rangeKey)?.days || 7;
  const from = minusDays(today, days);

  const { data: summary, isLoading, error, refetch } = useVetSummary(petId, from, today, visible);

  // `t` in the deps re-derives the flag/recap sentences when the app language changes.
  const flags = useMemo(() => (summary ? detectHealthFlags(summary) : []), [summary, t]);
  const recap = useMemo(() => (summary ? buildRecap(summary, flags) : ""), [summary, flags, t]);

  const onShare = async () => {
    if (!summary) return;
    try {
      await Share.share({ message: summaryToText(summary, flags, questions) });
    } catch {
      // Closing the sheet resolves (never lands here); a sheet that could not open says so (R6-3-02).
      Alert.alert(t("common.shareFailed"));
    }
  };

  const setQuestion = (i, v) =>
    setQuestions((qs) => qs.map((q, idx) => (idx === i ? v : q)));

  return (
    // Shared keyboard-safe shell (docs/keyboard-convention.md): the questions sit at
    // the bottom of a long report, so the focused one has to stay above the keyboard.
    <KeyboardSafeSheet
      visible={visible}
      onRequestClose={onClose}
      variant="screen"
      backgroundColor={C.cream}
      contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}
      header={
        <View style={styles.header}>
          <Stethoscope size={20} color={C.coral} />
          <Text style={{ flex: 1, fontSize: 18, fontWeight: "800", color: C.warmBrown, marginLeft: 8 }}>
            {t("health.vetSummary.title")}{currentPet?.name ? ` · ${currentPet.name}` : ""}
          </Text>
          <PressableScale accessibilityLabel={t("common.close")} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} testID="vetsummary-close" onPress={onClose}>
            <X size={22} color={C.warmBrown} />
          </PressableScale>
        </View>
      }
      // Range selector: hidden while typing to give the questions the room.
      subheader={
        <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 20, paddingTop: 14 }}>
          {RANGES.map((r) => (
            <PressableScale
              key={r.key}
              testID={`range-${r.key}`}
              accessibilityRole="button"
              accessibilityState={{ selected: rangeKey === r.key }}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => setRangeKey(r.key)}
              style={{
                paddingVertical: 8, paddingHorizontal: 16, borderRadius: RADIUS.chip,
                backgroundColor: rangeKey === r.key ? C.coral : C.sand,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "700", color: rangeKey === r.key ? "#FFF" : C.warmBrown }}>
                {t(r.labelKey)}
              </Text>
            </PressableScale>
          ))}
        </View>
      }
    >
      {isLoading && <ActivityIndicator color={C.coral} style={{ marginTop: 30 }} />}
      {error && !summary && (
        // Translated error WITH Retry (R4-4-15); a stale summary stays visible on a failed refetch.
        <ErrorState
          testID="vetsummary-error"
          message={t("health.vetSummary.loadError")}
          onRetry={() => refetch?.()}
          style={{ marginTop: 8 }}
        />
      )}

      {!isLoading && summary && (
        <>
          {/* Recap */}
          <View style={styles.recapCard} testID="vetsummary-recap">
            <Text style={{ fontSize: 14, color: C.warmBrown, lineHeight: 21 }}>{recap}</Text>
          </View>

          {/* Flags */}
          {flags.length > 0 && (
            <>
              <Text style={styles.sectionLabel}>{t("health.vetSummary.worthDiscussing")}</Text>
              {flags.map((f) => (
                <View key={f.key} testID={`flag-${f.key}`} style={styles.flagCard}>
                  <AlertCircle size={18} color={f.severity === "notable" ? C.coral : C.amber} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: "800", color: C.warmBrown }}>{f.title}</Text>
                    <Text style={{ fontSize: 13, color: C.mutedBrown, marginTop: 2 }}>{f.detail}</Text>
                  </View>
                </View>
              ))}
            </>
          )}

          {/* Stats */}
          <Text style={styles.sectionLabel}>{t("health.vetSummary.logsInPeriod")}</Text>
          <View style={[styles.recapCard, { flexDirection: "row", flexWrap: "wrap" }]}>
            <Stat label={t("health.vetSummary.stFood")} value={summary.food?.count || 0} />
            <Stat label={t("health.vetSummary.stStool")} value={summary.poo?.count || 0} />
            <Stat label={t("health.vetSummary.stUrination")} value={summary.pee?.count || 0} />
            <Stat label={t("health.vetSummary.stVomit")} value={summary.vomit?.episodes || 0} />
            <Stat label={t("health.vetSummary.stWalks")} value={summary.walks?.count || 0} />
            <Stat label={t("health.vetSummary.stPhotoChecks")} value={summary.photoChecks?.count || 0} />
            <Stat label={t("health.vetSummary.stQuickChecks")} value={summary.generalChecks?.count || 0} />
            <Stat label={t("health.vetSummary.stWeighIns")} value={summary.weight?.series?.length || 0} />
          </View>

          {/* Walk pattern — frequency (per week) + recent per-walk durations, so a vet sees
              the cadence, not just a total (ticket 2.102). Degrades if items/perWeek absent. */}
          {summary.walks?.count > 0 && (
            <View style={styles.recapCard} testID="walk-pattern">
              <Text style={{ fontSize: 13, fontWeight: "700", color: C.warmBrown }}>{t("health.vetSummary.walkPattern")}</Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown, marginTop: 4 }}>
                {t("health.vetSummary.walkPatternSummary", { perWeek: summary.walks.perWeek ?? 0 })}
                {summary.walks.items?.length
                  ? t("health.vetSummary.walkPatternRecent", {
                      list: summary.walks.items
                        .slice(0, 4)
                        .map((w) => w.duration_minutes)
                        .join(", "),
                    })
                  : ""}
              </Text>
            </View>
          )}

          {/* Weight */}
          {summary.weight?.series?.length > 0 && (
            <View style={styles.recapCard}>
              <Text style={{ fontSize: 13, fontWeight: "700", color: C.warmBrown }}>{t("health.vetSummary.weight")}</Text>
              <Text style={{ fontSize: 14, color: C.mutedBrown, marginTop: 4 }}>
                {t("health.vetSummary.weightSummary", {
                  first: summary.weight.series[0].weight,
                  firstUnit: normalizeWeightUnit(summary.weight.series[0].unit),
                  last: summary.weight.series[summary.weight.series.length - 1].weight,
                  lastUnit: normalizeWeightUnit(summary.weight.series[summary.weight.series.length - 1].unit),
                  count: summary.weight.series.length,
                })}
              </Text>
            </View>
          )}

          {/* Medications */}
          {(summary.meds || []).length > 0 && (
            <>
              <Text style={styles.sectionLabel}>{t("health.vetSummary.medications")}</Text>
              {summary.meds.map((m, i) => (
                <View key={`${m.name}-${i}`} style={[styles.flagCard, { flexDirection: "column", alignItems: "stretch", gap: 4 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: C.warmBrown }}>
                      {m.name}{m.dose ? ` · ${m.dose}` : ""}
                    </Text>
                    {m.total > 0 ? (
                      <Text style={{ fontSize: 13, color: m.missed ? C.coral : C.green, fontWeight: "700" }}>
                        {t("health.vetSummary.medGiven", { given: m.given, total: m.total })}
                      </Text>
                    ) : null}
                  </View>
                  {m.total > 0 ? (
                    (m.missed > 0 || m.issues > 0) ? (
                      <Text style={{ fontSize: 12, color: C.mutedBrown }}>
                        {[
                          m.missed > 0 ? t("health.vetSummary.medSkipped", { count: m.missed }) : null,
                          m.issues > 0 ? t("health.vetSummary.medIssues", { count: m.issues }) : null,
                        ].filter(Boolean).join(" · ")}
                      </Text>
                    ) : null
                  ) : (
                    <Text style={{ fontSize: 12, color: C.mutedBrown }}>{t("health.vetSummary.medNoDoses")}</Text>
                  )}
                  {(m.notes || []).map((n, j) => (
                    <Text key={j} style={{ fontSize: 12, color: n.issue ? C.coral : C.warmBrown }}>
                      • {t("health.vetSummary.medNote", { date: n.date, text: n.text })}
                    </Text>
                  ))}
                </View>
              ))}
            </>
          )}

          {/* The owner's notes on meals, walks and other logs (Hoy "Agregar nota", Registrar > Historial) */}
          {(summary.ownerNotes || []).length > 0 && (
            <>
              <Text style={styles.sectionLabel}>{t("health.vetSummary.ownerNotes")}</Text>
              <View style={styles.recapCard} testID="vetsummary-owner-notes">
                {summary.ownerNotes.map((n, i) => (
                  <Text key={`${n.type}-${n.at}-${i}`} style={{ fontSize: 14, color: C.warmBrown, marginBottom: 4 }}>
                    • {t("health.vetSummary.ownerNote", { type: ownerNoteTypeLabel(n.type), date: toDateStr(n.at), text: n.text })}
                  </Text>
                ))}
              </View>
            </>
          )}

          {/* Conditions / allergies */}
          {((summary.conditions || []).length > 0 || (summary.allergies || []).length > 0) && (
            <>
              <Text style={styles.sectionLabel}>{t("health.vetSummary.conditionsAllergies")}</Text>
              <View style={styles.recapCard}>
                {summary.conditions?.map((c, i) => (
                  <Text key={`c${i}`} style={{ fontSize: 14, color: C.warmBrown, marginBottom: 4 }}>
                    • {c.condition}{c.status ? ` (${conditionStatusLabel(t, c.status)})` : ""}
                  </Text>
                ))}
                {summary.allergies?.map((a, i) => (
                  <Text key={`a${i}`} style={{ fontSize: 14, color: C.warmBrown, marginBottom: 4 }}>
                    • {t("health.vetSummary.allergyLine", { allergen: a.allergen })}{a.severity ? ` (${allergySeverityLabel(t, a.severity)})` : ""}
                  </Text>
                ))}
              </View>
            </>
          )}

          {/* Questions for the vet */}
          <Text style={styles.sectionLabel}>{t("health.vetSummary.questionsForVet")}</Text>
          {questions.map((q, i) => (
            <TextInput
              accessibilityLabel={t("health.vetSummary.questionPlaceholder", { n: i + 1 })}
              key={i}
              ref={(node) => {
                questionRefs.current[i] = node;
              }}
              returnKeyType={i < questions.length - 1 ? "next" : "done"}
              blurOnSubmit={i === questions.length - 1}
              onSubmitEditing={() => questionRefs.current[i + 1]?.focus()}
              testID={`question-${i}`}
              value={q}
              onChangeText={(v) => setQuestion(i, v)}
              placeholder={t("health.vetSummary.questionPlaceholder", { n: i + 1 })}
              placeholderTextColor={C.mutedBrown + "90"}
              style={styles.input}
            />
          ))}

          {/* Disclaimer */}
          <View style={styles.disclaimer}>
            <Text style={{ fontSize: 12, color: C.mutedBrown, lineHeight: 17 }}>{getDisclaimer()}</Text>
          </View>

          {/* Share */}
          <PressableScale testID="vetsummary-share" accessibilityRole="button" onPress={onShare} style={styles.shareBtn}>
            <Share2 size={18} color="#FFF" />
            <Text style={{ fontSize: 16, fontWeight: "800", color: "#FFF" }}>{t("health.vetSummary.shareWithVet")}</Text>
          </PressableScale>
        </>
      )}
    </KeyboardSafeSheet>
  );
}

const styles = {
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.peach,
  },
  recapCard: {
    backgroundColor: C.card,
    borderRadius: RADIUS.card,
    padding: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.peach,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: C.mutedBrown,
    letterSpacing: 0.8,
    marginTop: 20,
    marginBottom: 10,
  },
  flagCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.card,
    borderRadius: RADIUS.control,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.peach,
  },
  input: {
    backgroundColor: C.card,
    borderRadius: RADIUS.control,
    padding: 14,
    fontSize: 14,
    color: C.warmBrown,
    borderWidth: 1,
    borderColor: C.peach,
    marginBottom: 8,
  },
  disclaimer: {
    backgroundColor: C.sand,
    borderRadius: RADIUS.control,
    padding: 14,
    marginTop: 16,
  },
  shareBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.coral,
    borderRadius: RADIUS.control,
    paddingVertical: 16,
    marginTop: 20,
  },
};
