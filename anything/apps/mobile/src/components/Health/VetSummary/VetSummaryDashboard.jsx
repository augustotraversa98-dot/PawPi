import React, { useState, useMemo } from "react";
import { View, Text } from "react-native";
import { FileText, AlertCircle } from "lucide-react-native";
import { COLORS, MATERIALS, RADIUS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import VetSummaryModal from "./VetSummaryModal";
import { useCurrentPet } from "@/hooks/usePetProfile";
import { useVetSummary } from "@/hooks/useVetSummary";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { detectHealthFlags } from "@/utils/healthInsights";
import { useTranslation } from "react-i18next";

// Real Vet Summary entry card (ticket 2.50) — replaces the hardcoded stats. Shows the active
// pet's real 7-day log counts + how many things are "worth discussing", and opens the modal.
function minusDays(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
}

export default function VetSummaryDashboard() {
  const { t } = useTranslation();
  const [showModal, setShowModal] = useState(false);
  const { data: currentPet } = useCurrentPet();
  const today = getLocalPostDateString();
  const from = minusDays(today, 7);

  const { data: summary } = useVetSummary(currentPet?.id, from, today);
  const flags = useMemo(() => (summary ? detectHealthFlags(summary) : []), [summary]);

  const totalLogs = summary
    ? (summary.food?.count || 0) +
      (summary.poo?.count || 0) +
      (summary.pee?.count || 0) +
      (summary.vomit?.events?.length || 0) +
      (summary.walks?.count || 0) +
      (summary.wellness?.count || 0) +
      (summary.generalChecks?.count || 0) +
      (summary.weight?.series?.length || 0)
    : 0;
  const photos = summary?.photoChecks?.count || 0;
  const meds = (summary?.meds || []).length;

  return (
    <>
      <View style={{ backgroundColor: COLORS.card, borderRadius: RADIUS.card, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: MATERIALS.hairline }}>
        <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 12 }}>
          <View
            style={{
              width: 48, height: 48, borderRadius: 24, backgroundColor: COLORS.coral,
              alignItems: "center", justifyContent: "center", marginRight: 12,
            }}
          >
            <FileText color="#fff" size={24} />
          </View>
          <Text style={{ flex: 1, fontSize: 20, fontWeight: "700", color: COLORS.warmBrown }}>
            {t("healthUi.vetSummaryDashboard.vetSummary")}
          </Text>
        </View>

        {/* Real recent activity */}
        <View
          style={{
            backgroundColor: COLORS.sand, borderRadius: RADIUS.control, padding: 16, marginBottom: 16,
            borderWidth: 1, borderColor: MATERIALS.hairline,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: COLORS.warmBrown, marginBottom: 8 }}>
            {t("healthUi.vetSummaryDashboard.recentActivityLast7Days")}
          </Text>
          {/* Counts only once the summary is read: "0 logs · 0 photos · 0 meds" while loading or after a
              failed read was a made-up zero (R4-4-15). */}
          {summary ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            <Text testID="dash-logs" style={{ fontSize: 12, color: COLORS.mutedBrown }}>📊 {t("healthUi.vetSummaryDashboard.logsCount", { count: totalLogs })}</Text>
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown }}>📸 {t("healthUi.vetSummaryDashboard.photosCount", { count: photos })}</Text>
            <Text style={{ fontSize: 12, color: COLORS.mutedBrown }}>💊 {t("healthUi.vetSummaryDashboard.medsCount", { count: meds })}</Text>
          </View>
          ) : null}
          {flags.length > 0 && (
            <View testID="dash-flags" style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10 }}>
              <AlertCircle size={14} color={COLORS.coral} />
              <Text style={{ fontSize: 12, color: COLORS.warmBrown, fontWeight: "700" }}>
                {t("healthUi.vetSummaryDashboard.flags", { count: flags.length })}
              </Text>
            </View>
          )}
        </View>

        <PressableScale
          testID="open-vetsummary"
          accessibilityRole="button"
          onPress={() => setShowModal(true)}
          style={{
            backgroundColor: COLORS.coral, borderRadius: RADIUS.control, paddingVertical: 14,
            alignItems: "center", flexDirection: "row", justifyContent: "center",
          }}
        >
          <FileText color="#fff" size={20} style={{ marginRight: 8 }} />
          <Text style={{ flexShrink: 1, color: "#fff", fontSize: 16, fontWeight: "600" }}>{t("healthUi.vetSummaryDashboard.createVetSummary")}</Text>
        </PressableScale>
      </View>

      <VetSummaryModal visible={showModal} onClose={() => setShowModal(false)} />
    </>
  );
}
