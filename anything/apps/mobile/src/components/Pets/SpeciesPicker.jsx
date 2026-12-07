// "What kind of pet?" — the species choice for onboarding, Add a pet and Edit pet.
//
// Dog and cat are large tiles (the two main species). "Another kind of pet" reveals the rest (bird, horse, reptile,
// small pet, fish, other) as smaller tiles. The stored value is the stable key from constants/species.js; the label
// comes from i18n (species.names.*). Emoji only, never the paw: the brand kit keeps the paw for the PawPi mark.

import React, { useState } from "react";
import { View, Text, Pressable } from "react-native";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { PRIMARY_SPECIES, SPECIES_KEYS, SPECIES_EMOJI, normalizeSpecies } from "@/constants/species";

const MORE_SPECIES = SPECIES_KEYS.filter((key) => !PRIMARY_SPECIES.includes(key));

function Tile({ speciesKey, selected, onPress, large, label }) {
  return (
    <Pressable
      testID={`species-option-${speciesKey}`}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: large ? 1 : undefined,
        minWidth: large ? undefined : "30%",
        flexGrow: large ? 1 : 1,
        flexDirection: large ? "column" : "row",
        alignItems: "center",
        justifyContent: "center",
        gap: large ? SPACING.xs : 6,
        paddingVertical: large ? SPACING.lg : SPACING.sm,
        paddingHorizontal: SPACING.sm,
        minHeight: 44,
        borderRadius: RADIUS.control,
        borderWidth: 2,
        borderColor: selected ? COLORS.coral : MATERIALS.hairline,
        backgroundColor: selected ? COLORS.coral : MATERIALS.surface,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ fontSize: large ? 32 : 20 }}>{SPECIES_EMOJI[speciesKey]}</Text>
      <Text
        style={[
          large ? TYPE.headline : TYPE.callout,
          { fontWeight: "700", color: selected ? "#FFF" : COLORS.warmBrown },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {selected && !large ? <Check size={16} color="#FFF" /> : null}
    </Pressable>
  );
}

export default function SpeciesPicker({ value, onChange, title, testID = "species-picker" }) {
  const { t } = useTranslation();
  const current = normalizeSpecies(value);
  const [showMore, setShowMore] = useState(!PRIMARY_SPECIES.includes(current));
  const label = (key) => t(`species.names.${key}`);

  return (
    <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel={title || t("species.pickerLabel")}>
      {title ? (
        <Text style={[TYPE.headline, { color: COLORS.warmBrown, marginBottom: SPACING.sm }]}>{title}</Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: SPACING.sm }}>
        {PRIMARY_SPECIES.map((key) => (
          <Tile
            key={key}
            large
            speciesKey={key}
            label={label(key)}
            selected={current === key}
            onPress={() => onChange(key)}
          />
        ))}
      </View>
      {showMore ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.sm }}>
          {MORE_SPECIES.map((key) => (
            <Tile
              key={key}
              speciesKey={key}
              label={label(key)}
              selected={current === key}
              onPress={() => onChange(key)}
            />
          ))}
        </View>
      ) : null}
      {!PRIMARY_SPECIES.includes(current) ? null : (
        <Pressable
          testID="species-more-toggle"
          accessibilityRole="button"
          onPress={() => setShowMore((v) => !v)}
          style={{ alignSelf: "flex-start", paddingVertical: SPACING.sm, minHeight: 44, justifyContent: "center" }}
        >
          <Text style={[TYPE.callout, { color: COLORS.coral, fontWeight: "700" }]}>
            {showMore ? t("species.fewerKinds") : t("species.moreKinds")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
