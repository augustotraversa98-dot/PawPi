import React, { useState } from "react";
import { View, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { FileText, ChevronDown, ChevronUp } from "lucide-react-native";
import { COLORS, TYPE, SPACING, RADIUS, MATERIALS } from "@/constants/theme";
import { PressableScale } from "@/components/ui";
import { usePetVisitSummaries } from "@/hooks/useVisitSummaries";
import { formatLocalDate } from "@/utils/localeDateTime";

// "Visit <date> summary" in the pet's vet record: the summaries a vet recorded with Vet Voice and put on this pet's
// record (migration 0202). Read-only for the owner and family (the vet wrote it). Nothing at all while there is none.

const SECTIONS = ["reason", "findings", "diagnosis", "treatment", "next_steps"];

function VisitCard({ item, t }) {
  const [open, setOpen] = useState(false);
  const date = formatLocalDate(`${item.visit_date}T12:00:00`, { day: "numeric", month: "long" });
  const sections = SECTIONS.filter((k) => String(item.summary?.[k] ?? "").trim());
  return (
    <View
      testID={`pet-visit-summary-${item.id}`}
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1.5,
        borderColor: MATERIALS.hairline,
        padding: SPACING.lg,
        marginBottom: SPACING.md,
      }}
    >
      <PressableScale
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        testID={`pet-visit-summary-toggle-${item.id}`}
        style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}
      >
        <FileText size={22} color={COLORS.coral} />
        <View style={{ flex: 1 }}>
          <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t("visitSummaries.item", { date })}</Text>
          {item.clinic_name ? (
            <Text style={[TYPE.footnote, { color: COLORS.mutedBrown }]}>{t("visitSummaries.from", { clinic: item.clinic_name })}</Text>
          ) : null}
        </View>
        {open ? <ChevronUp size={20} color={COLORS.mutedBrown} /> : <ChevronDown size={20} color={COLORS.mutedBrown} />}
      </PressableScale>
      {open
        ? sections.map((key) => (
            <View key={key} style={{ marginTop: SPACING.md }}>
              <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "800" }]}>{t(`vetVisit.editor.${key}`)}</Text>
              <Text style={[TYPE.body, { color: COLORS.warmBrown, marginTop: 2 }]} selectable>
                {item.summary[key]}
              </Text>
            </View>
          ))
        : null}
    </View>
  );
}

export function VisitSummariesSection({ petId }) {
  const { t } = useTranslation();
  const { data } = usePetVisitSummaries(petId ?? null);
  const summaries = Array.isArray(data) ? data : [];
  if (summaries.length === 0) return null;
  return (
    <View testID="pet-visit-summaries" style={{ marginBottom: SPACING.lg }}>
      <Text style={[TYPE.title2, { color: COLORS.warmBrown, marginBottom: SPACING.md }]}>{t("visitSummaries.title")}</Text>
      {summaries.map((item) => (
        <VisitCard key={item.id} item={item} t={t} />
      ))}
    </View>
  );
}

export default VisitSummariesSection;
