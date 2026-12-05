import React from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { COLORS, TYPE, MATERIALS, SPACING } from "@/constants/theme";

// Shared social stat strip — the pet social profile (pet-profile.jsx) and the business
// storefront (service/provider.jsx) render the SAME row so the two profiles read alike.
// Presentational only: the caller passes already-resolved label strings + values (the pet
// screen is English-only; the business screen passes t()-translated labels), so this file
// never touches i18n. Each stat: { key, value, label, color?, onPress?, testID? }. A stat
// with onPress renders as a tappable pill (testID defaults to `stat-<label>`); otherwise a
// plain pill. Hairline dividers sit between pills.
export function SocialStatRow({ stats = [] }) {
  return (
    <View
      style={{
        backgroundColor: MATERIALS.surface,
        flexDirection: "row",
        paddingVertical: SPACING.lg + 2,
        paddingHorizontal: SPACING.md,
        borderBottomWidth: 1,
        borderBottomColor: MATERIALS.hairline,
      }}
    >
      {stats.map((stat, i) => {
        // Pull `key` out of the spread — React keys must be passed directly, never spread.
        const { key, ...pill } = stat;
        return (
          <React.Fragment key={key ?? stat.label}>
            {i > 0 ? (
              <View style={{ width: 1, backgroundColor: MATERIALS.hairline }} />
            ) : null}
            <StatPill {...pill} />
          </React.Fragment>
        );
      })}
    </View>
  );
}

function StatPill({ value, label, color, onPress, testID }) {
  const inner = (
    <>
      <Text style={[TYPE.title2, { color: color || COLORS.warmBrown }]}>
        {value}
      </Text>
      {/* One line that SHRINKS to fit instead of breaking mid-word in narrow pills / longer
          languages (QA 2026-10-16 bug 06: "Publicacione/s diarias"). */}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={[
          TYPE.caption,
          { color: COLORS.mutedBrown, marginTop: 2, textAlign: "center", alignSelf: "stretch" },
        ]}
      >
        {label}
      </Text>
    </>
  );
  if (onPress) {
    return (
      <TouchableOpacity
        testID={testID ?? `stat-${label}`}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${value} ${label}`}
        activeOpacity={0.7}
        style={{ alignItems: "center", flex: 1 }}
      >
        {inner}
      </TouchableOpacity>
    );
  }
  return <View style={{ alignItems: "center", flex: 1 }}>{inner}</View>;
}

export default SocialStatRow;
