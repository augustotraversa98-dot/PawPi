import React from "react";
import { View, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { formatDisplayDate } from "@/utils/canonicalDateTime";

// After Quick add saved everything: what was saved, in place of the form, so "1 guardado" cannot be missed and there is
// nothing left to press twice.

const NAME_KEYS = ["name", "title", "product_name", "allergen", "condition", "note"];
const DATE_KEYS = ["next_due", "appointment_date", "date_given", "last_given", "start_date", "date", "diagnosed_date", "note_date"];

const firstOf = (fields, keys) => keys.map((key) => fields?.[key]).find((value) => typeof value === "string" && value.trim());

/** One saved item as { name, detail }: the reminder's day and repeat, else the record's main date. */
export function summaryLine(draft, t) {
  const f = draft.fields || {};
  const name = firstOf(f, NAME_KEYS) || t(`smartEntry.type.${draft.type}`);
  if (draft.type === "reminder") {
    const details = [];
    if (f.next_due) details.push(t("smartEntry.summary.onDay", { date: formatDisplayDate(f.next_due) }));
    if (f.repeat) details.push(t("smartEntry.summary.repeats", { repeat: t(`smartEntry.choice.repeat.${f.repeat}`) }));
    return { name, detail: details.join(" · ") };
  }
  const day = firstOf(f, DATE_KEYS);
  return { name, detail: day ? formatDisplayDate(day) : "" };
}

export default function SavedSummary({ drafts, count }) {
  const { t } = useTranslation();
  return (
    <View
      testID="quick-add-summary"
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: MATERIALS.surface,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: MATERIALS.hairline,
        padding: SPACING.lg,
        gap: SPACING.md,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: COLORS.coral,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Check size={20} color="#FFF" />
        </View>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[TYPE.headline, { color: COLORS.warmBrown, fontWeight: "800" }]}>
            {t("smartEntry.summary.title")}
          </Text>
          <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>{t("smartEntry.savedCount", { count })}</Text>
        </View>
      </View>
      {drafts.map((draft) => {
        const { name, detail } = summaryLine(draft, t);
        return (
          <View
            key={draft.id}
            testID={`summary-${draft.id}`}
            style={{ borderTopWidth: 1, borderTopColor: MATERIALS.hairline, paddingTop: SPACING.sm, gap: 2 }}
          >
            <Text style={[TYPE.caption, { color: COLORS.mutedBrown }]}>{t(`smartEntry.type.${draft.type}`)}</Text>
            <Text style={[TYPE.body, { color: COLORS.warmBrown, fontWeight: "700" }]}>{name}</Text>
            {!!detail && <Text style={[TYPE.subhead, { color: COLORS.warmBrown }]}>{detail}</Text>}
          </View>
        );
      })}
    </View>
  );
}
