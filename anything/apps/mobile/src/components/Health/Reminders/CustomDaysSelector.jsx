import React from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { WALK_ROUTINE_COLORS as C } from "@/constants/walkRoutineColors";
import { useTranslation } from "react-i18next";
import { DAY_CHIP_LABELS, dayChipLabel } from "./DayChips";

export default function CustomDaysSelector({ selectedDays, onToggleDay }) {
  const { t } = useTranslation();
  return (
    <View style={{ marginBottom: 16 }}>
      <Text
        style={{
          fontSize: 12,
          fontWeight: "600",
          color: C.mutedBrown,
          marginBottom: 8,
        }}
      >
        {t("routinesUi.customDaysSelector.selectDays")}
      </Text>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        {DAY_CHIP_LABELS.map((_en, dayIndex) => {
          const selected = (selectedDays || []).includes(dayIndex);
          const day = dayChipLabel(t, dayIndex);
          return (
            <TouchableOpacity
              key={dayIndex}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={day}
              onPress={() => onToggleDay(dayIndex)}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: selected ? C.sage : C.sand,
                justifyContent: "center",
                alignItems: "center",
                borderWidth: 1,
                borderColor: selected ? C.sage : C.peach,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  color: selected ? "#FFF" : C.mutedBrown,
                }}
              >
                {day}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}
